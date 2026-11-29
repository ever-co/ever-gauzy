import { ConflictException, NotFoundException } from '@nestjs/common';
import {
	ApprovalPolicyTypesStringEnum,
	ID,
	StatusTypesEnum,
	StatusTypesMapRequestApprovalEnum
} from '@gauzy/contracts';
import { RequestContext } from '../core/context';
import { isWithinOrganizationBoundary } from '../core/crud/organization-boundary';
import type {
	IRequestApprovalAnswerTransaction,
	IRequestApprovalLinkedDocument,
	IRequestApprovalSettlement,
	RequestApprovalLinkedDocumentKind
} from './request-approval.service';

/**
 * Moves the document a settling decision is about, on the answer's transaction.
 *
 * The document is read on the transaction, in the scope its own service reads it in — the caller's tenant, withdrawn
 * rows left out, and the caller's organization unless they are a tenant administrator — and is not found otherwise.
 *
 * @param settlement The request as the locked read found it, what the answer did, and the transaction.
 * @throws NotFoundException when the document is not in the caller's scope.
 * @throws ConflictException when a time-off request was decided otherwise.
 */
export async function moveLinkedDocument({
	requestApproval,
	outcome,
	transaction
}: IRequestApprovalSettlement): Promise<void> {
	const tenantId = RequestContext.currentTenantId() ?? requestApproval.tenantId;

	if (requestApproval.requestType === ApprovalPolicyTypesStringEnum.TIME_OFF) {
		const timeOffStatus = StatusTypesMapRequestApprovalEnum[outcome.status] as StatusTypesEnum;
		const timeOff = await readLinkedDocument(transaction, 'time-off', requestApproval.requestId, tenantId);
		await moveTimeOff(transaction, timeOff.id, tenantId, timeOffStatus);
	} else if (requestApproval.requestType === ApprovalPolicyTypesStringEnum.EQUIPMENT_SHARING) {
		const sharing = await readLinkedDocument(transaction, 'equipment-sharing', requestApproval.requestId, tenantId);
		await transaction.moveEquipmentSharing(sharing.id, tenantId, outcome.status);
	}
}

/**
 * Reads the document a request is about, in the scope its own service reads it in.
 *
 * It is read under a row lock, held until the answer commits: the organization checked is the one the row holds
 * now, and stays so through the write that moves it. A plain read on MySQL (REPEATABLE READ) answers from the
 * transaction's snapshot, taken at the slots' read, so a document an administrator moved to another organization
 * since then still read as the former one, and the write (by id and tenant) then moved it in the new one.
 *
 * @throws NotFoundException when it is not there, or outside the caller's organization boundary.
 */
async function readLinkedDocument(
	transaction: IRequestApprovalAnswerTransaction,
	kind: RequestApprovalLinkedDocumentKind,
	id: ID,
	tenantId: ID
): Promise<IRequestApprovalLinkedDocument> {
	const document = id && tenantId ? await transaction.readLinkedDocument(kind, id, tenantId, true) : null;

	if (!document || !isWithinOrganizationBoundary(document.organizationId)) {
		throw new NotFoundException(`The ${kind} this request approval is about was not found.`);
	}

	return document;
}

/**
 * Moves the time-off request a decision is about.
 *
 * The leave moves only while it is `REQUESTED` (a compare-and-set, as the time-off route's own 409 states). A
 * leave can already carry the status this decision gives it — it was decided through its own route — and the
 * answer is written then, instead of being refused. Any other status stands, such as an administrator deciding an
 * approved leave the other way.
 *
 * After a compare-and-set that moved nothing, the leave is read again under a row lock: on MySQL (REPEATABLE READ)
 * a plain read answers from the transaction's snapshot, which predates a decision the time-off route committed
 * while the answer ran, and would still show the leave `REQUESTED`.
 *
 * A leave that moves takes its leave balance with it, by the time-off route's own rules (see
 * `IRequestApprovalAnswerTransaction.moveTimeOff`, ever-co/ever-gauzy#10183); a leave its own route decided has
 * settled its balance then.
 *
 * @param transaction The answer's transaction.
 * @param id The time-off request.
 * @param tenantId The caller's tenant.
 * @param status The status the decision gives it.
 * @throws ConflictException when the leave was decided otherwise.
 * @throws BadRequestException when its policy requires sufficient balance and its balances cannot cover it.
 */
async function moveTimeOff(
	transaction: IRequestApprovalAnswerTransaction,
	id: ID,
	tenantId: ID,
	status: StatusTypesEnum
): Promise<void> {
	if ((await transaction.moveTimeOff(id, tenantId, status)) > 0) {
		return;
	}
	if ((await transaction.readLinkedDocument('time-off', id, tenantId, true))?.status === status) {
		return;
	}
	throw new ConflictException('Request time off is Conflict');
}
