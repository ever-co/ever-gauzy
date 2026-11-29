// Must stay first: loads the entity graph before any handler pulls an entity (see activity.controller.spec.ts).
import '../../../../core/entities/internal';

import { TimesheetStatus } from '@gauzy/contracts';
import { Timesheet } from '../../timesheet.entity';
import { ITimesheetStatusChange, TimesheetStatusTransition } from '../../../time-tracking-events';
import { TimesheetSubmitCommand } from '../timesheet-submit.command';
import { TimesheetSubmitHandler } from './timesheet-submit.handler';

// A database that takes row locks, as PostgreSQL and MySQL do.
jest.mock('@gauzy/config', () => ({
	...jest.requireActual('@gauzy/config'),
	isBetterSqlite3: jest.fn(() => false),
	isSqlite: jest.fn(() => false)
}));

/**
 * A submit and a withdrawal tell of each timesheet they changed (`time_tracking.timesheet.status_changed`) only while
 * an outbox consumer listens for it: in the write's transaction where the outbox can share it, right after the write
 * otherwise. Without a consumer they write exactly as before.
 */
const ORGANIZATION_ID = 'org-acme';

const pendingTimesheet = (id: string) => ({
	id,
	tenantId: 'tenant-acme',
	organizationId: ORGANIZATION_ID,
	employeeId: `employee-${id}`,
	status: TimesheetStatus.PENDING,
	employee: { user: { email: `${id}@example.com` } }
});

function setup({ consumed = true, within = true } = {}) {
	const repository = { name: 'the transaction repository' };
	const manager = { getRepository: jest.fn(() => repository) };
	const dataSource = { transaction: jest.fn(async (work: (m: unknown) => unknown) => work(manager)) };
	const timeSheetService = { find: jest.fn(), update: jest.fn().mockResolvedValue({ affected: 1 }) };
	const statusEvents = {
		isConsumed: jest.fn(() => consumed),
		appendsWithinWrites: jest.fn(() => within),
		recordWithin: jest.fn(async () => undefined),
		record: jest.fn(async () => undefined)
	};
	const emailService = { timesheetSubmit: jest.fn() };
	const handler = new TimesheetSubmitHandler(
		timeSheetService as never,
		emailService as never,
		dataSource as never,
		statusEvents as never
	);
	const run = (status: 'submit' | 'unsubmit', ids = ['ts-1', 'ts-2']) =>
		handler.execute(new TimesheetSubmitCommand({ ids, status, organizationId: ORGANIZATION_ID } as never));
	return { repository, manager, dataSource, timeSheetService, statusEvents, run };
}

describe('TimesheetSubmitHandler: the timesheet status event', () => {
	afterEach(() => jest.restoreAllMocks());

	it('writes and answers as before when no consumer listens', async () => {
		const { dataSource, timeSheetService, statusEvents, run } = setup({ consumed: false });
		timeSheetService.find
			.mockResolvedValueOnce([pendingTimesheet('ts-1')])
			.mockResolvedValueOnce([pendingTimesheet('ts-1')]);

		const answered = await run('submit');
		await run('unsubmit');

		expect(answered).toEqual([pendingTimesheet('ts-1')]);
		expect(dataSource.transaction).not.toHaveBeenCalled();
		expect(timeSheetService.update).toHaveBeenCalledTimes(2);
		expect(timeSheetService.update.mock.contexts.every((context) => context === timeSheetService)).toBe(true);
		expect(statusEvents.recordWithin).not.toHaveBeenCalled();
		expect(statusEvents.record).not.toHaveBeenCalled();
	});

	it('tells of each submission in the transaction of its claim, written through that transaction', async () => {
		const { repository, manager, dataSource, timeSheetService, statusEvents, run } = setup();
		timeSheetService.find
			.mockResolvedValueOnce([pendingTimesheet('ts-1'), pendingTimesheet('ts-2')])
			.mockResolvedValueOnce([pendingTimesheet('ts-1'), pendingTimesheet('ts-2')]);
		// Another submit won the race for ts-2: its claim changes no row
		timeSheetService.update.mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 0 });

		await run('submit');

		expect(dataSource.transaction).toHaveBeenCalledTimes(2);
		expect(manager.getRepository).toHaveBeenCalledWith(Timesheet);
		const writtenThrough = timeSheetService.update.mock.contexts.map(
			(context: { typeOrmRepository?: unknown }) => context.typeOrmRepository
		);
		expect(writtenThrough).toEqual([repository, repository]);
		expect(statusEvents.recordWithin).toHaveBeenCalledTimes(1);
		const [usedManager, changes] = statusEvents.recordWithin.mock.calls[0] as unknown as [
			unknown,
			ITimesheetStatusChange[]
		];
		expect(usedManager).toBe(manager);
		expect(changes).toHaveLength(1);
		expect(changes[0].transition).toBe(TimesheetStatusTransition.SUBMITTED);
		expect(changes[0].previousStatus).toBe(TimesheetStatus.PENDING);
		expect(changes[0].timesheet).toMatchObject({
			id: 'ts-1',
			tenantId: 'tenant-acme',
			employeeId: 'employee-ts-1'
		});
		expect(changes[0].timesheet.submittedAt).toEqual(timeSheetService.update.mock.calls[0][1].submittedAt);
		expect(statusEvents.record).not.toHaveBeenCalled();
	});

	it('tells of each submission right after its claim where the outbox cannot share the transaction', async () => {
		const { dataSource, timeSheetService, statusEvents, run } = setup({ within: false });
		timeSheetService.find
			.mockResolvedValueOnce([pendingTimesheet('ts-1'), pendingTimesheet('ts-2')])
			.mockResolvedValueOnce([pendingTimesheet('ts-1'), pendingTimesheet('ts-2')]);
		timeSheetService.update.mockResolvedValueOnce({ affected: 0 }).mockResolvedValueOnce({ affected: 1 });

		await run('submit');

		expect(dataSource.transaction).not.toHaveBeenCalled();
		expect(statusEvents.record).toHaveBeenCalledTimes(1);
		const [changes] = statusEvents.record.mock.calls[0] as unknown as [ITimesheetStatusChange[]];
		expect(changes.map((change) => change.timesheet.id)).toEqual(['ts-2']);
		expect(statusEvents.recordWithin).not.toHaveBeenCalled();
	});

	it('tells of the withdrawal of each submitted timesheet, read under lock in the transaction of the write', async () => {
		const { repository, manager, timeSheetService, statusEvents, run } = setup();
		timeSheetService.find
			.mockResolvedValueOnce([{ ...pendingTimesheet('ts-1'), submittedAt: new Date('2026-11-23T17:00:00.000Z') }])
			.mockResolvedValueOnce([]);

		await run('unsubmit');

		const [submittedRead] = timeSheetService.find.mock.calls[0];
		expect(submittedRead.where.submittedAt.type).toBe('not');
		expect(submittedRead.lock).toEqual({ mode: 'pessimistic_write' });
		expect(timeSheetService.find.mock.contexts[0].typeOrmRepository).toBe(repository);
		// The write an unannounced withdrawal makes, through the transaction
		expect(timeSheetService.update).toHaveBeenCalledTimes(1);
		const [criteria, payload] = timeSheetService.update.mock.calls[0];
		expect(criteria.organizationId).toBe(ORGANIZATION_ID);
		expect(criteria.id.value).toEqual(['ts-1', 'ts-2']);
		expect(payload).toEqual({ submittedAt: null });
		expect(timeSheetService.update.mock.contexts[0].typeOrmRepository).toBe(repository);
		const [usedManager, changes] = statusEvents.recordWithin.mock.calls[0] as unknown as [
			unknown,
			ITimesheetStatusChange[]
		];
		expect(usedManager).toBe(manager);
		expect(changes).toHaveLength(1);
		expect(changes[0]).toMatchObject({
			transition: TimesheetStatusTransition.WITHDRAWN,
			previousStatus: TimesheetStatus.PENDING,
			timesheet: { id: 'ts-1', submittedAt: null }
		});
	});
});
