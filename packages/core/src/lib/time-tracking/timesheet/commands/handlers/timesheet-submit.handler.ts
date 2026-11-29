import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { NotAcceptableException, NotFoundException, Optional } from '@nestjs/common';
import { DataSource, EntityManager, FindOneOptions, In, Not, IsNull } from 'typeorm';
import { ID, ITimesheet } from '@gauzy/contracts';
import { isEmpty } from '@gauzy/utils';
import { EmailService } from './../../../../email-send/email.service';
import { TimesheetSubmitCommand } from '../timesheet-submit.command';
import { TimeSheetService } from '../../timesheet.service';
import { Timesheet } from '../../timesheet.entity';
import { TimesheetStatusEventsService } from '../../timesheet-status-events.service';
import { ITimesheetStatusChange, TimesheetStatusTransition } from '../../../time-tracking-events';
import { lockedForChange } from '../../../time-log/time-log-history.writer';

/**
 * The timesheet service with its TypeORM repository bound to a transaction's manager, so that its scoped reads and
 * writes take part in that transaction (the view `TaskService.inUpdateTransaction` writes a task through).
 *
 * @param service The timesheet service.
 * @param manager The manager of the transaction.
 */
function timesheetServiceIn(service: TimeSheetService, manager: EntityManager): TimeSheetService {
	return Object.create(service, {
		typeOrmRepository: { value: manager.getRepository(Timesheet), configurable: true }
	});
}

/** The submission of a pending timesheet, at the time the claim stamped. */
function submittedChangeOf(timesheet: ITimesheet, submittedAt: Date): ITimesheetStatusChange {
	return {
		timesheet: { ...timesheet, submittedAt },
		transition: TimesheetStatusTransition.SUBMITTED,
		previousStatus: timesheet.status ?? null
	};
}

/** The withdrawal of a timesheet that was submitted. */
function withdrawnChangeOf(timesheet: ITimesheet): ITimesheetStatusChange {
	return {
		timesheet: { ...timesheet, submittedAt: null },
		transition: TimesheetStatusTransition.WITHDRAWN,
		previousStatus: timesheet.status ?? null
	};
}

@CommandHandler(TimesheetSubmitCommand)
export class TimesheetSubmitHandler implements ICommandHandler<TimesheetSubmitCommand> {
	constructor(
		readonly _timeSheetService: TimeSheetService,
		readonly _emailService: EmailService,
		// Tell of each submission and withdrawal in the outbox while a consumer listens for them; a handler built
		// without them writes as before.
		@Optional() private readonly dataSource?: DataSource,
		@Optional() private readonly statusEvents?: TimesheetStatusEventsService
	) {}

	/**
	 * Marks one timesheet as submitted, only while it is still not submitted.
	 *
	 * @param service The timesheet service the write goes through: a transaction's view of it, when the submission is
	 * told of in that transaction.
	 * @returns `true` when this call made the timesheet submitted, `false` when another submit got there first.
	 */
	private async claim(
		id: ID,
		organizationId: ID,
		submittedAt: Date,
		service: TimeSheetService = this._timeSheetService
	): Promise<boolean> {
		try {
			const result = await service.update({ id, organizationId, submittedAt: IsNull() }, { submittedAt });
			// One `UPDATE ... WHERE submittedAt IS NULL` statement: the database lets a single caller change the
			// row, and `affected` says whether that caller was this one (both ORMs report it).
			return ((result as { affected?: number } | undefined)?.affected ?? 0) > 0;
		} catch (error) {
			// `update` by criteria throws when no row matches any more: another submit won the race
			if (error instanceof NotFoundException) {
				return false;
			}
			throw error;
		}
	}

	/**
	 * Whether the submissions and withdrawals are told of in the outbox: only while a consumer listens for them.
	 */
	private announcesChanges(): boolean {
		return this.statusEvents?.isConsumed() === true;
	}

	/** Whether they are told of in the transaction of their write (see `TimesheetStatusEventsService`). */
	private announcesWithinWrites(): boolean {
		const hasDataSource = Boolean(this.dataSource);
		return hasDataSource && this.statusEvents.appendsWithinWrites();
	}

	/**
	 * Claims one pending timesheet (see {@link claim}) and, when the change is announced, tells of its submission: in
	 * the claim's transaction where the outbox can share it, right after the claim otherwise.
	 *
	 * @param timesheet The timesheet, as read pending.
	 * @param announces Whether the change is announced (see {@link announcesChanges}).
	 * @returns Whether this call made the timesheet submitted.
	 */
	private async submitOne(
		timesheet: ITimesheet,
		organizationId: ID,
		submittedAt: Date,
		announces: boolean
	): Promise<boolean> {
		if (!announces) {
			return await this.claim(timesheet.id, organizationId, submittedAt);
		}
		const change = submittedChangeOf(timesheet, submittedAt);
		if (this.announcesWithinWrites()) {
			return await this.dataSource.transaction(async (manager) => {
				const service = timesheetServiceIn(this._timeSheetService, manager);
				const claimed = await this.claim(timesheet.id, organizationId, submittedAt, service);
				if (claimed) {
					await this.statusEvents.recordWithin(manager, [change]);
				}
				return claimed;
			});
		}
		const claimed = await this.claim(timesheet.id, organizationId, submittedAt);
		if (claimed) {
			await this.statusEvents.record([change]);
		}
		return claimed;
	}

	/**
	 * Withdraws the timesheets with the write an unannounced withdrawal makes, and tells of each one it withdrew: those
	 * read as submitted through the same scope, in the write's transaction (rows locked) where the outbox can share it,
	 * right after the write otherwise.
	 */
	private async withdrawAnnounced(ids: ID[], organizationId: ID): Promise<void> {
		if (this.announcesWithinWrites()) {
			await this.dataSource.transaction(async (manager) => {
				const service = timesheetServiceIn(this._timeSheetService, manager);
				const changes = await this.withdraw(service, ids, organizationId, lockedForChange());
				await this.statusEvents.recordWithin(manager, changes);
			});
			return;
		}
		const changes = await this.withdraw(this._timeSheetService, ids, organizationId, {});
		await this.statusEvents.record(changes);
	}

	/**
	 * Clears `submittedAt` on the timesheets, as an unannounced withdrawal does.
	 *
	 * @param lock The lock the submitted timesheets are read under.
	 * @returns The withdrawal of each timesheet that was submitted.
	 */
	private async withdraw(
		service: TimeSheetService,
		ids: ID[],
		organizationId: ID,
		lock: Pick<FindOneOptions, 'lock'>
	): Promise<ITimesheetStatusChange[]> {
		const submitted = await service.find({
			where: { id: In(ids), organizationId, submittedAt: Not(IsNull()) },
			...lock
		});
		await service.update({ id: In(ids), organizationId }, { submittedAt: null });
		return submitted.map(withdrawnChangeOf);
	}

	/**
	 * Submits multiple timesheets by updating their status and sending notifications.
	 *
	 * @param {TimesheetSubmitCommand} command - The command containing timesheet IDs and submission status.
	 * @returns {Promise<ITimesheet[]>} - A promise resolving to the submitted timesheets.
	 *
	 * @throws {NotAcceptableException} - If no timesheet IDs are provided.
	 *
	 * @description
	 * This method updates the submission status of multiple timesheets. If the status is 'submit',
	 * it marks them as submitted by setting `submittedAt` to the current date. It then retrieves
	 * the updated timesheets and sends email notifications to employees.
	 */
	public async execute(command: TimesheetSubmitCommand): Promise<ITimesheet[]> {
		const { input } = command;
		let { ids, status, organizationId } = input;

		// Validate input
		if (isEmpty(ids)) {
			throw new NotAcceptableException('You cannot submit a timesheet without providing IDs');
		}

		// Normalize `ids` to always be an array
		ids = Array.isArray(ids) ? ids : [ids];

		const isSubmit = status === 'submit';
		const announcesChanges = this.announcesChanges();

		// Timesheets that are already submitted keep their original `submittedAt` and are not announced again:
		// a repeated submit (double click, retried request, a bulk submit that overlaps) used to move the
		// submission time forward and email the employee once more for every call.
		const newlySubmittedIds = new Set<ID>();
		// The first claim that failed for another reason than a lost race, reported once the rest is announced
		let claimFailure: unknown;

		if (isSubmit) {
			const pending = await this._timeSheetService.find({
				where: { id: In(ids), organizationId, submittedAt: IsNull() }
			});

			// Each timesheet is claimed on its own, guarded by `submittedAt IS NULL` in the statement itself.
			// When two submits overlap, both may have read the timesheet as pending, but only one write can
			// still match: the loser neither moves the timestamp nor emails, and is not reported as an error.
			// Every claim is awaited, so one that fails does not hide the ones that committed: those are no
			// longer pending, so a retry would never announce them.
			const submittedAt = new Date();
			const outcomes = await Promise.allSettled(
				pending.map((timesheet) => this.submitOne(timesheet, organizationId, submittedAt, announcesChanges))
			);
			outcomes.forEach((outcome, index) => {
				if (outcome.status === 'fulfilled') {
					if (outcome.value) {
						newlySubmittedIds.add(pending[index].id);
					}
				} else if (claimFailure === undefined) {
					claimFailure = outcome.reason;
				}
			});

			// Nothing this call submitted is left to announce: the failure is the whole answer
			if (claimFailure !== undefined && newlySubmittedIds.size === 0) {
				throw claimFailure;
			}
		} else if (announcesChanges) {
			await this.withdrawAnnounced(ids, organizationId);
		} else {
			await this._timeSheetService.update({ id: In(ids), organizationId }, { submittedAt: null });
		}

		// Fetch updated timesheets with employee and user details
		const timesheets = await this._timeSheetService.find({
			relations: { employee: { user: true } },
			where: {
				id: In(ids),
				organizationId,
				submittedAt: Not(IsNull())
			},
			select: {
				employee: {
					id: true,
					organizationId: true,
					user: {
						id: true,
						firstName: true,
						lastName: true,
						email: true
					}
				}
			}
		});

		// Send email notifications
		if (isSubmit) {
			timesheets.forEach((timesheet: ITimesheet) => {
				// Only the timesheets this call submitted are announced
				if (!newlySubmittedIds.has(timesheet.id)) {
					return;
				}
				// Retrieve employee and user details
				const employee = timesheet.employee;
				// Send email notification to employee
				if (employee?.user?.email) {
					this._emailService.timesheetSubmit(employee.user.email, timesheet);
				}
			});
		}

		// The timesheets this call did submit are announced; the claim that failed is still reported, and a retry
		// submits it (the others are no longer pending, so they are neither stamped nor emailed again)
		if (claimFailure !== undefined) {
			throw claimFailure;
		}

		return timesheets;
	}
}
