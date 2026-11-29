// Must stay first: loads the entity graph before any service pulls an entity (see time-log.service.spec.ts).
import '../core/entities/internal';

import { HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CommandBus } from '@nestjs/cqrs';
import { IManualTimeInput, IUser, TimeLogSourceEnum } from '@gauzy/contracts';
import { MultiORMEnum } from '../core/utils';
import { asTenantUser, createTenantFixture } from '../core/testing/tenant-isolation/tenant-isolation.fixtures';
import { ManagedEmployeeService } from '../employee/managed-employee.service';
import { TypeOrmEmployeeRepository } from '../employee/repository/type-orm-employee.repository';
import { mockRequestContext } from './testing/recording-query-builder';
import { at, SPAN_EMPLOYEE_ID, SPAN_ORGANIZATION_ID, SPAN_TENANT_ID, TimeSpanStore } from './testing/time-span-store';
import { TimeLogCreateCommand } from './time-log/commands';
import { TypeOrmTimeLogRepository } from './time-log/repository/type-orm-time-log.repository';
import { TimeLogService } from './time-log/time-log.service';
import { TimerService } from './timer/timer.service';
import {
	assertWriteAllowed,
	ITimeLogWriteGuard,
	TIME_LOG_WRITE_GUARD,
	TimeLogUpdateKind,
	WriteGuardRefusedException
} from './time-tracking.ports';

/**
 * The optional ports `TIME_LOG_WRITE_GUARD`, `TASK_WRITE_GUARD` and `TIMESHEET_APPROVAL_ROUTER`: a bound fake guard
 * can refuse each write it is asked about, before anything of it is written, and a write it lets go on is written as
 * before. Unbound, nothing is asked: the existing suites of each write cover that path unchanged.
 */

const LOCKED = { code: 'TIMESHEET_LOCKED', message: 'The timesheet of 2 November is approved and locked.' };

/** What a refused call threw, or null when it went through. */
async function refusalOf(call: Promise<unknown>): Promise<WriteGuardRefusedException | null> {
	return call.then(
		() => null,
		(error) => error
	);
}

/** Asserts a 422 refusal with the guard's code and message. */
function expectLockedRefusal(error: WriteGuardRefusedException | null): void {
	expect(error).toBeInstanceOf(WriteGuardRefusedException);
	expect(error.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
	expect(error.getResponse()).toEqual(LOCKED);
}

describe('time-tracking write guards', () => {
	afterEach(() => jest.restoreAllMocks());

	describe('assertWriteAllowed', () => {
		it('lets the write go on when the guard answers nothing', () => {
			expect(() => assertWriteAllowed(null)).not.toThrow();
			expect(() => assertWriteAllowed(undefined)).not.toThrow();
		});

		it("answers a refusal with 422, the guard's code and its message", () => {
			let thrown: unknown;
			try {
				assertWriteAllowed(LOCKED);
			} catch (error) {
				thrown = error;
			}

			expectLockedRefusal(thrown as WriteGuardRefusedException);
			expect((thrown as WriteGuardRefusedException).refusal).toBe(LOCKED);
		});
	});

	describe('TIME_LOG_WRITE_GUARD on manual time (TimeLogService)', () => {
		const USER_ID = '2e4f6a8c-0b1d-4e3f-9a5b-7c9d1e3f5a72';
		let store: TimeSpanStore;
		let service: TimeLogService;
		let guard: { [K in keyof ITimeLogWriteGuard]-?: jest.Mock };
		let tagLinksTransaction: jest.Mock;

		beforeEach(async () => {
			store = new TimeSpanStore();
			guard = {
				beforeStart: jest.fn(),
				beforeCreate: jest.fn(),
				beforeUpdate: jest.fn(),
				beforeDelete: jest.fn()
			};
			tagLinksTransaction = jest.fn().mockResolvedValue(undefined);
			const employee = {
				id: SPAN_EMPLOYEE_ID,
				organizationId: SPAN_ORGANIZATION_ID,
				organization: { id: SPAN_ORGANIZATION_ID, futureDateAllowed: true, allowManualTime: true }
			};
			const deleteQuery: Record<string, unknown> = { alias: 'time_log' };
			for (const step of ['setFindOptions', 'where', 'andWhere']) {
				deleteQuery[step] = () => deleteQuery;
			}
			deleteQuery.getMany = async () => [store.read('edited')];

			const module: TestingModule = await Test.createTestingModule({
				providers: [TimeLogService, { provide: TIME_LOG_WRITE_GUARD, useValue: guard }]
			})
				.useMocker((token) => {
					if (token === TypeOrmEmployeeRepository) {
						return { findOne: jest.fn().mockResolvedValue(employee) };
					}
					if (token === CommandBus) {
						return { execute: store.execute };
					}
					if (token === ManagedEmployeeService) {
						return { canManageEmployee: jest.fn().mockResolvedValue(true) };
					}
					if (token === TypeOrmTimeLogRepository) {
						return {
							metadata: { tableName: 'time_log' },
							find: jest.fn().mockResolvedValue([]),
							createQueryBuilder: () => deleteQuery,
							manager: {
								getRepository: () => ({ find: jest.fn().mockResolvedValue([]) }),
								transaction: tagLinksTransaction
							}
						};
					}
					return {};
				})
				.compile();

			service = module.get<TimeLogService>(TimeLogService);
			Object.defineProperty(service, 'ormType', { value: MultiORMEnum.TypeORM });
			mockRequestContext({
				tenantId: SPAN_TENANT_ID,
				user: { id: USER_ID, employeeId: SPAN_EMPLOYEE_ID },
				canChangeSelectedEmployee: true
			});
			jest.spyOn(service, 'findOneByIdString').mockImplementation(async (id) => store.read(id));
			jest.spyOn(console, 'log').mockImplementation(() => undefined);
		});

		const manualTime = (from: string, to: string) =>
			({
				employeeId: SPAN_EMPLOYEE_ID,
				organizationId: SPAN_ORGANIZATION_ID,
				startedAt: at(from),
				stoppedAt: at(to)
			}) as IManualTimeInput;

		it('refuses time added by hand before any overlapped entry is cut or anything is written', async () => {
			store.addTimeLog('tracked', '10:30', '12:00');
			const before = store.shapes();
			guard.beforeCreate.mockResolvedValue(LOCKED);

			const error = await refusalOf(service.addManualTime(manualTime('10:00', '11:00')));

			expectLockedRefusal(error);
			expect(store.shapes()).toEqual(before);
			expect(store.execute).not.toHaveBeenCalled();
			const [check] = guard.beforeCreate.mock.calls[0];
			expect(check.uploadedByTracker).toBe(false);
			expect(check.entry).toMatchObject({
				employeeId: SPAN_EMPLOYEE_ID,
				organizationId: SPAN_ORGANIZATION_ID,
				tenantId: SPAN_TENANT_ID,
				startedAt: at('10:00'),
				stoppedAt: at('11:00')
			});
		});

		it('writes time the guard lets go on as before', async () => {
			guard.beforeCreate.mockResolvedValue(null);

			await service.addManualTime(manualTime('10:00', '11:00'));

			const commands = store.execute.mock.calls.map(([command]) => command);
			expect(commands.some((command) => command instanceof TimeLogCreateCommand)).toBe(true);
		});

		it('refuses an edit before anything is cut or written', async () => {
			store.addTimeLog('edited', '09:00', '10:00');
			store.addTimeLog('tracked', '10:30', '12:00');
			const before = store.shapes();
			guard.beforeUpdate.mockResolvedValue(LOCKED);

			const error = await refusalOf(service.updateManualTime('edited', manualTime('10:00', '11:00')));

			expectLockedRefusal(error);
			expect(store.shapes()).toEqual(before);
			expect(store.execute).not.toHaveBeenCalled();
			const [check] = guard.beforeUpdate.mock.calls[0];
			expect(check.kind).toBe(TimeLogUpdateKind.EDIT);
			expect(check.timeLog.id).toBe('edited');
			expect(check.changes).toMatchObject({ startedAt: at('10:00'), stoppedAt: at('11:00') });
		});

		it('refuses filing an entry under other tags before the tags are written', async () => {
			store.addTimeLog('edited', '09:00', '10:00');
			guard.beforeUpdate.mockResolvedValue(LOCKED);

			const error = await refusalOf(service.updateTimeLogTags('edited', { tags: [] }));

			expectLockedRefusal(error);
			expect(tagLinksTransaction).not.toHaveBeenCalled();
			expect(guard.beforeUpdate.mock.calls[0][0]).toMatchObject({
				kind: TimeLogUpdateKind.TAGS,
				changes: { tags: [] }
			});
		});

		it('refuses a deletion before anything is deleted', async () => {
			store.addTimeLog('edited', '09:00', '10:00');
			const before = store.shapes();
			guard.beforeDelete.mockResolvedValue(LOCKED);

			const error = await refusalOf(
				service.deleteTimeLogs({ logIds: ['edited'], organizationId: SPAN_ORGANIZATION_ID } as never)
			);

			expectLockedRefusal(error);
			expect(store.shapes()).toEqual(before);
			expect(store.execute).not.toHaveBeenCalled();
			expect(guard.beforeDelete.mock.calls[0][0].timeLogs.map((log: { id: string }) => log.id)).toEqual([
				'edited'
			]);
		});
	});

	describe('TIME_LOG_WRITE_GUARD on a timer start (TimerService)', () => {
		const fixture = createTenantFixture({ user: { employeeId: 'employee-marie' } as IUser });
		const employee = {
			id: 'employee-marie',
			organizationId: fixture.organizationId,
			tenantId: fixture.tenantId,
			isTrackingEnabled: true
		};

		let restore: () => void;
		let execute: jest.Mock;
		let stopPreviousRunningTimers: jest.Mock;
		let beforeStart: jest.Mock;
		let service: TimerService;

		const createCommandOf = () =>
			execute.mock.calls.find(([command]) => command instanceof TimeLogCreateCommand)?.[0] as
				TimeLogCreateCommand | undefined;

		beforeEach(() => {
			({ restore } = asTenantUser(fixture));
			execute = jest.fn(async () => ({ id: 'log-new' }));
			beforeStart = jest.fn();
			const employeeService = { findOneByUserId: jest.fn(async () => employee), update: jest.fn() };
			const manager = { findOne: jest.fn(), getRepository: () => ({ find: jest.fn(async () => []) }) };
			service = new TimerService(
				{ manager } as never,
				undefined as never,
				undefined as never,
				undefined as never,
				employeeService as never,
				{ execute } as never,
				undefined as never,
				{ beforeStart }
			);
			stopPreviousRunningTimers = jest.fn(async () => undefined);
			Object.assign(service, { stopPreviousRunningTimers });
		});

		afterEach(() => restore());

		it('refuses a start before the run going is stopped or anything is written', async () => {
			beforeStart.mockResolvedValue(LOCKED);

			const error = await refusalOf(service.startTimer({ source: TimeLogSourceEnum.TEAMS, taskId: 'task-done' }));

			expectLockedRefusal(error);
			expect(stopPreviousRunningTimers).not.toHaveBeenCalled();
			expect(createCommandOf()).toBeUndefined();
			expect(beforeStart.mock.calls[0][0].run).toMatchObject({
				employeeId: 'employee-marie',
				organizationId: fixture.organizationId,
				tenantId: fixture.tenantId,
				taskId: 'task-done',
				source: TimeLogSourceEnum.TEAMS,
				isRunning: true
			});
		});

		it('starts the run the guard was asked about when it lets the start go on', async () => {
			beforeStart.mockResolvedValue(undefined);

			await service.startTimer({ source: TimeLogSourceEnum.TEAMS });

			expect(stopPreviousRunningTimers).toHaveBeenCalledTimes(1);
			expect(createCommandOf()?.input).toEqual(beforeStart.mock.calls[0][0].run);
		});
	});
});
