// Must stay first: loads the entity graph before the service and the handler pull an entity.
import '../core/entities/internal';

import { ForbiddenException } from '@nestjs/common';
import { IRequestApprovalRouteResult, RequestApprovalStatusTypesEnum, StatusTypesEnum } from '@gauzy/contracts';
import { CrudService } from '../core/crud/crud.service';
import { MultiORMEnum } from '../core/utils';
import { CoreRequestApprovalRouter } from './request-approval.router';
import {
	ADMIN,
	MARIE,
	TENANT,
	Row,
	answerHarness,
	asUser,
	copy,
	fakeManagerOf,
	slotOf,
	timeOffApprovalRow
} from './testing/request-approval-answer.harness';

/**
 * The optional request-approval router (`REQUEST_APPROVAL_ROUTER`): asked on every answer, under the request's row
 * lock and on the answer's transaction. Unbound, or handing the answer back, the answer is recorded exactly as without
 * it; handled, the answer is the router's and the classic flow records nothing.
 */

const { REQUESTED, APPROVED, REFUSED } = RequestApprovalStatusTypesEnum;

/** A router that answers every call as it is told to, and keeps each request as it was handed over. */
function routerAnswering(result: IRequestApprovalRouteResult) {
	const asked: Row[] = [];
	const route = jest.fn(
		async (...args: Parameters<CoreRequestApprovalRouter['route']>): Promise<IRequestApprovalRouteResult> => {
			asked.push(copy(args[0]));
			return result;
		}
	);
	const onSettledOutside = jest.fn<Promise<void>, Parameters<CoreRequestApprovalRouter['onSettledOutside']>>(
		async () => undefined
	);
	const router: CoreRequestApprovalRouter = { route, onSettledOutside };
	return { router, route, onSettledOutside, asked };
}

describe('RequestApprovalService.answer and the request-approval router', () => {
	beforeEach(() => {
		jest.spyOn(CrudService.prototype, 'ormType', 'get').mockReturnValue(MultiORMEnum.TypeORM);
	});
	afterEach(() => jest.restoreAllMocks());

	describe('unbound', () => {
		it('records the answer, moves the leave and writes the request, as without a router', async () => {
			asUser(ADMIN);
			const { store, answer } = answerHarness(timeOffApprovalRow());

			const answered = await answer(APPROVED);

			expect(answered.status).toBe(APPROVED);
			expect(store.commits).toEqual([
				`time-off:time-off-1:${StatusTypesEnum.APPROVED}`,
				`request:approval-1:${APPROVED}`
			]);
		});
	});

	describe('bound, not handled', () => {
		it('is asked once, under the lock, on the answer transaction, then the answer is recorded as without it', async () => {
			asUser(ADMIN);
			const { router, route, asked } = routerAnswering({ handled: false });
			const { store, answer } = answerHarness(timeOffApprovalRow(), router);

			const answered = await answer(REFUSED);

			expect(answered.status).toBe(REFUSED);
			expect(store.commits).toEqual([
				`time-off:time-off-1:${StatusTypesEnum.DENIED}`,
				`request:approval-1:${REFUSED}`
			]);
			expect(route).toHaveBeenCalledTimes(1);
			const [, verdict, actor, transaction] = route.mock.calls[0];
			expect(asked[0]).toMatchObject({ id: 'approval-1', tenantId: TENANT, status: REQUESTED });
			expect(verdict).toBe(REFUSED);
			expect(actor).toEqual({ userId: ADMIN.id, employeeId: null, isTenantAdmin: true });
			expect(fakeManagerOf(transaction)).toBe(store.managers[0]);
		});

		it('keeps the classic refusals: an approver without the time-off route role is still refused (403)', async () => {
			asUser(MARIE);
			const { router } = routerAnswering({ handled: false });
			const { store, answer } = answerHarness(timeOffApprovalRow({ employeeApprovals: [slotOf(MARIE)] }), router);

			await expect(answer(APPROVED)).rejects.toBeInstanceOf(ForbiddenException);
			expect(store.commits).toEqual([]);
		});
	});

	describe('bound, handled', () => {
		it('answers what the router answers, and records none of the classic writes', async () => {
			asUser(MARIE);
			const routed = { ...timeOffApprovalRow({ employeeApprovals: [slotOf(MARIE)] }), name: 'Decided on a task' };
			const { router, route } = routerAnswering({ handled: true, request: routed as never });
			route.mockImplementation(async (_request, _verdict, _actor, transaction) => {
				fakeManagerOf(transaction).write('router:task-decided');
				return { handled: true, request: routed as never };
			});
			const { store, answer } = answerHarness(timeOffApprovalRow({ employeeApprovals: [slotOf(MARIE)] }), router);

			const answered = await answer(APPROVED);

			expect(answered).toMatchObject({ name: 'Decided on a task', status: REQUESTED });
			// What the router wrote on the answer's transaction commits with it; no slot, status or leave moves.
			expect(store.commits).toEqual(['router:task-decided']);
			expect(route.mock.calls[0][2]).toEqual({
				userId: MARIE.id,
				employeeId: MARIE.employeeId,
				isTenantAdmin: false
			});
		});

		it('answers the locked request when the router names none', async () => {
			asUser(ADMIN);
			const { router } = routerAnswering({ handled: true });
			const { store, answer } = answerHarness(timeOffApprovalRow(), router);

			const answered = await answer(APPROVED);

			expect(answered).toMatchObject({ id: 'approval-1', status: REQUESTED });
			expect(store.commits).toEqual([]);
		});

		it('rolls the whole answer back when the router refuses it', async () => {
			asUser(ADMIN);
			const { router, route } = routerAnswering({ handled: true });
			route.mockImplementation(async (_request, _verdict, _actor, transaction) => {
				fakeManagerOf(transaction).write('router:task-decided');
				throw new ForbiddenException('Not an assignee of this step.');
			});
			const { store, answer } = answerHarness(timeOffApprovalRow(), router);

			await expect(answer(APPROVED)).rejects.toBeInstanceOf(ForbiddenException);
			expect(store.commits).toEqual([]);
		});
	});
});
