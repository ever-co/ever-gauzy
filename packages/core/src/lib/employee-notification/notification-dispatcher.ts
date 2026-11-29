import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { MikroORM } from '@mikro-orm/core';
import { v5 as uuidV5 } from 'uuid';
import {
	BaseEntityEnum,
	ID,
	IEmployeeNotificationCreateInput,
	INotificationDispatch,
	INotificationDispatcher,
	INotificationDispatchResult,
	INotificationRecipientOutcome,
	NotificationDispatchOutcomeEnum
} from '@gauzy/contracts';
import { RequestContext } from '../core/context/request-context';
import { redactDatabaseError } from '../core/errors/database-error';
import { runInTimerReminderContext } from '../time-tracking/timer-reminder/timer-reminder-context';
import { EmployeeNotificationService } from './employee-notification.service';
import { INotificationCategoryFiling, notificationCategoryFilingOf } from './notification-category.registry';
import { TypeOrmEmployeeNotificationRepository } from './repository/type-orm-employee-notification.repository';

/**
 * What a plugin binds to send notices its own way (preferences, outside channels, bundling). Features do not inject
 * it: they inject {@link NotificationDispatcher}, which sends through the core's employee notifications while nothing
 * is bound.
 */
export const NOTIFICATION_DISPATCHER = Symbol('NOTIFICATION_DISPATCHER');

/** The namespace of the notification ids a `dedupeKey` gives. Never change it: the ids are what makes a key send once. */
export const NOTIFICATION_DEDUPE_NAMESPACE = '6228d457-3698-464f-9719-a0b30bacd106';

/** Who a notice sent outside a request is filed as: nobody, with no employee and no permission. */
const BACKGROUND_SENDER_NAME = 'Notification';

/**
 * The id of the notification a dedupe key files for one recipient: the same on every run, process and database, so a
 * second dispatch finds the first one by its primary key. None without a key.
 */
export function dedupedNotificationIdOf(tenantId: ID, dedupeKey: string | null | undefined, employeeId: ID): ID | null {
	if (!dedupeKey) {
		return null;
	}
	return uuidV5([tenantId, dedupeKey, employeeId].join('\u0000'), NOTIFICATION_DEDUPE_NAMESPACE);
}

/** The employees a dispatch names, each once, in the order it first names them. */
export function distinctRecipientIdsOf(dispatch: INotificationDispatch): ID[] {
	const named = (dispatch.recipients ?? []).map((recipient) => recipient?.employeeId);
	const ids = named.filter(Boolean);
	return [...new Set(ids)];
}

/** An employee notification to create, under the id its dedupe key gives when it has one. */
type DispatchedNotificationInput = IEmployeeNotificationCreateInput & { id?: ID };

/** The employee notification a dispatch files for one recipient: the columns a platform notice of today fills. */
function notificationInputOf(
	dispatch: INotificationDispatch,
	filing: INotificationCategoryFiling,
	employeeId: ID,
	id: ID | null
): DispatchedNotificationInput {
	const input: DispatchedNotificationInput = {
		title: dispatch.title,
		type: filing.type,
		// The column holds any record type key; its type is older than the record types plugins register.
		entity: dispatch.record.recordType as BaseEntityEnum,
		entityId: dispatch.record.recordId,
		receiverEmployeeId: employeeId,
		organizationId: dispatch.organizationId,
		tenantId: dispatch.tenantId
	};
	if (dispatch.body) {
		input.message = dispatch.body;
	}
	if (dispatch.sentByEmployeeId) {
		input.sentByEmployeeId = dispatch.sentByEmployeeId;
	}
	if (filing.category) {
		input.category = filing.category;
	}
	if (id) {
		input.id = id;
	}
	return input;
}

function alreadySent(employeeId: ID, notificationId: ID): INotificationRecipientOutcome {
	return { employeeId, notificationId, outcome: NotificationDispatchOutcomeEnum.ALREADY_SENT };
}

/**
 * The core's way to send a notice: one employee notification per recipient, filed by
 * `EmployeeNotificationService.create` like every notification of the platform, so the bell, the Inbox and the
 * real-time channel show it as they show any other. Priority and link have no column here: the in-app entry opens the
 * record.
 *
 * A plugin bound to {@link NOTIFICATION_DISPATCHER} that keeps in-app entries as employee notifications files them
 * through this class, never through {@link NotificationDispatcher}, which would hand the notice back to it.
 */
@Injectable()
export class EmployeeNotificationDispatcher implements INotificationDispatcher {
	private readonly logger = new Logger(EmployeeNotificationDispatcher.name);

	constructor(
		private readonly notifications: EmployeeNotificationService,
		private readonly repository: TypeOrmEmployeeNotificationRepository,
		/** Opens the MikroORM request context a background notice is written in under DB_ORM=mikro-orm. */
		@Optional() private readonly orm?: MikroORM
	) {}

	/**
	 * Sends the notice in the request context it is called in, or, when that context has no tenant (a job, a sweep,
	 * an outbox consumer), in a context of the notice's own tenant and organization: the tenant-aware writes stamp the
	 * tenant from the request context, so a notice filed without one would have no tenant.
	 *
	 * @throws Error when no loaded package declares the notice's category, or when this process opens no request
	 * context of the notice's tenant; nothing is filed then.
	 */
	async notify(dispatch: INotificationDispatch): Promise<INotificationDispatchResult> {
		const filing = notificationCategoryFilingOf(dispatch.category);
		if (RequestContext.currentTenantId()) {
			return await this.notifyEach(dispatch, filing);
		}
		const scope = { tenantId: dispatch.tenantId, organizationId: dispatch.organizationId };
		return await runInTimerReminderContext(
			scope,
			() => this.notifyEach(dispatch, filing),
			BACKGROUND_SENDER_NAME,
			this.orm
		);
	}

	private async notifyEach(
		dispatch: INotificationDispatch,
		filing: INotificationCategoryFiling
	): Promise<INotificationDispatchResult> {
		const recipients: INotificationRecipientOutcome[] = [];
		for (const employeeId of distinctRecipientIdsOf(dispatch)) {
			recipients.push(await this.notifyOne(dispatch, filing, employeeId));
		}
		return { recipients };
	}

	/** Files the notice for one recipient, unless its dedupe key filed it before. A failure is logged and reported. */
	private async notifyOne(
		dispatch: INotificationDispatch,
		filing: INotificationCategoryFiling,
		employeeId: ID
	): Promise<INotificationRecipientOutcome> {
		const tenantId = RequestContext.currentTenantId() ?? dispatch.tenantId;
		const id = dedupedNotificationIdOf(tenantId, dispatch.dedupeKey, employeeId);
		try {
			if (id && (await this.isFiled(id, tenantId))) {
				return alreadySent(employeeId, id);
			}
			const input = notificationInputOf(dispatch, filing, employeeId, id);
			const notification = await this.notifications.create(input);
			return {
				employeeId,
				notificationId: notification?.id ?? null,
				outcome: NotificationDispatchOutcomeEnum.SENT
			};
		} catch (error) {
			// Another process filed the same key between the check and the insert.
			if (await this.wasFiledMeanwhile(id, tenantId)) {
				return alreadySent(employeeId, id);
			}
			// Redacted: a driver error carries the bound values (the title, the body) in its parameters.
			this.logger.warn(
				`A notice of category ${dispatch.category} was not filed for employee ${employeeId}:`,
				redactDatabaseError(error)
			);
			return { employeeId, notificationId: null, outcome: NotificationDispatchOutcomeEnum.FAILED };
		}
	}

	/** Whether a notification of that id exists in the tenant, deleted since or not. */
	private async isFiled(id: ID, tenantId: ID): Promise<boolean> {
		const found = await this.repository.findOne({
			where: { id, tenantId },
			select: { id: true },
			withDeleted: true
		});
		return Boolean(found);
	}

	private async wasFiledMeanwhile(id: ID | null, tenantId: ID): Promise<boolean> {
		if (!id) {
			return false;
		}
		try {
			return await this.isFiled(id, tenantId);
		} catch {
			return false;
		}
	}
}

/**
 * What a feature injects to send a notice: the dispatcher a plugin bound to {@link NOTIFICATION_DISPATCHER}, else
 * the core's employee notifications ({@link EmployeeNotificationDispatcher}). With nothing bound, a notice is an
 * employee notification per recipient, as every notification of the platform is today.
 */
@Injectable()
export class NotificationDispatcher implements INotificationDispatcher {
	constructor(
		private readonly employeeNotifications: EmployeeNotificationDispatcher,
		@Optional() @Inject(NOTIFICATION_DISPATCHER) private readonly bound?: INotificationDispatcher
	) {}

	async notify(dispatch: INotificationDispatch): Promise<INotificationDispatchResult> {
		if (this.bound) {
			return await this.bound.notify(dispatch);
		}
		return await this.employeeNotifications.notify(dispatch);
	}
}
