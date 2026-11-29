// The recorded MySQL statements state their dialect in their own cases; every other case keeps the configured one.
jest.mock('@gauzy/config', () => {
	const actual = jest.requireActual('@gauzy/config');
	return { ...actual, isPostgres: jest.fn(actual.isPostgres), isMySQL: jest.fn(actual.isMySQL) };
});

// Must stay first: loads the entity graph before an entity is read (see user.create.handler.spec.ts).
import '../core/entities/internal';

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
import { DataSource, EntityManager as TypeOrmEntityManager, Repository } from 'typeorm';
import { MikroORM } from '@mikro-orm/core';
import { BetterSqliteDriver } from '@mikro-orm/better-sqlite';
import { isMySQL, isPostgres } from '@gauzy/config';
import {
	IUsageMeterAddInput,
	IUsageMeterReadInput,
	UsageGrainEnum,
	UsageSubjectKindEnum,
	UsageUnitEnum
} from '@gauzy/contracts';
import { RequestContext } from '../core/context/request-context';
import { UsageCounter } from '../core/entities/internal';
import { MultiORMEnum } from '../core/utils';
import { CreateUsageCounter1791000029900 } from '../database/migrations/1791000029900-CreateUsageCounter';
import { MikroOrmUsageCounterRepository } from './repository/mikro-orm-usage-counter.repository';
import { TypeOrmUsageCounterRepository } from './repository/type-orm-usage-counter.repository';
import { UsageMeterService } from './usage-meter.service';

/**
 * The usage meter on each ORM, against a real SQLite database the migration built: what it adds is read back per
 * subject, metric and window, concurrent adds of one counter end in one row holding their sum, and an add handed a
 * transaction is committed or rolled back with it.
 *
 * Each ORM's meter is handed the other ORM's repository as an object that fails the case the moment it is touched.
 * Every key is kept in one spelling, so the case-insensitive comparison of MySQL finds the same counters; the
 * statements sent to MySQL are recorded at the end.
 *
 * The concurrent adds also run on PostgreSQL and MySQL when the entities are mapped for them and an empty, throwaway
 * database is given:
 *
 *   DB_TYPE=postgres GAUZY_MIGRATION_TEST_POSTGRES_URL=postgres://user:password@host:port/empty_database \
 *     node --experimental-vm-modules node_modules/jest/bin/jest.js -c packages/core/jest.config.ts <this file>
 *   DB_TYPE=mysql GAUZY_MIGRATION_TEST_MYSQL_URL=mysql://user:password@host:port/empty_database ...
 */

const TIMEOUT = 5 * 60 * 1000;

const TENANT = '29900000-0000-4000-8000-00000000000a';
const OTHER_TENANT = '29900000-0000-4000-8000-00000000000b';
const ORGANIZATION = '29900000-0000-4000-8000-0000000000a1';
const AGENT_MARIE = '29900000-0000-4000-8000-0000000000c1';
const AGENT_LEO = '29900000-0000-4000-8000-0000000000c2';

/** Wednesday 25 November 2026, in the week that starts on Monday the 23rd. */
const WEDNESDAY = new Date('2026-11-25T10:15:30.250Z');
/** Sunday 29 November 2026, the last day of the same week. */
const SUNDAY = new Date('2026-11-29T23:59:59.000Z');
/** Monday 30 November 2026, the first day of the next week. */
const MONDAY = new Date('2026-11-30T00:00:00.000Z');
/** Tuesday 1 December 2026, the first day of the next month. */
const DECEMBER = new Date('2026-12-01T08:00:00.000Z');

const CONCURRENT_ADDS = 20;

/** `describe`, or `describe.skip` when the condition does not hold. */
function describeWhen(condition: boolean): jest.Describe {
	if (condition) {
		return describe;
	}
	return describe.skip;
}

/** A collaborator the meter must never reach here: any member it is asked for fails the case. */
function unreachable<T>(name: string): T {
	const fail = (_target: object, property: string | symbol) => {
		throw new Error(`The ${name} was reached (${String(property)}).`);
	};
	return new Proxy({}, { get: fail }) as unknown as T;
}

/** Builds the meter while `DB_ORM` names the ORM, as the platform builds it. */
function meterOn(
	orm: MultiORMEnum,
	typeOrmRepository: TypeOrmUsageCounterRepository,
	mikroOrmRepository: MikroOrmUsageCounterRepository
): UsageMeterService {
	const previous = process.env.DB_ORM;
	process.env.DB_ORM = orm;
	try {
		return new UsageMeterService(typeOrmRepository, mikroOrmRepository);
	} finally {
		if (previous === undefined) {
			delete process.env.DB_ORM;
		} else {
			process.env.DB_ORM = previous;
		}
	}
}

/** A TypeORM repository over a data source that maps no entity: the meter only runs statements on its manager. */
function typeOrmRepositoryOf(dataSource: DataSource): TypeOrmUsageCounterRepository {
	return new TypeOrmUsageCounterRepository(new Repository(UsageCounter, dataSource.manager));
}

/** Creates the tables the counter's keys point to, and the counter table through its migration. */
async function buildSchema(dataSource: DataSource, fixtureDdl: (table: string) => string): Promise<void> {
	for (const table of ['tenant', 'organization']) {
		await dataSource.query(fixtureDdl(table));
	}
	for (const tenant of [TENANT, OTHER_TENANT]) {
		await dataSource.query(placeholders(dataSource, `INSERT INTO "tenant" ("id") VALUES (?)`), [tenant]);
	}
	await dataSource.query(placeholders(dataSource, `INSERT INTO "organization" ("id") VALUES (?)`), [ORGANIZATION]);
	await runMigration(dataSource, 'up');
}

/** The statement with the driver's placeholders and quotes. */
function placeholders(dataSource: DataSource, sql: string): string {
	if (dataSource.options.type === 'postgres') {
		return sql.replace('?', '$1');
	}
	if (dataSource.options.type === 'mysql') {
		return sql.replace(/"/g, '`');
	}
	return sql;
}

async function runMigration(dataSource: DataSource, direction: 'up' | 'down'): Promise<void> {
	const queryRunner = dataSource.createQueryRunner();
	try {
		await new CreateUsageCounter1791000029900()[direction](queryRunner);
	} finally {
		await queryRunner.release();
	}
}

/** The counter rows as the table holds them, by grain. */
async function storedCounters(dataSource: DataSource): Promise<Array<{ grain: string; value: number }>> {
	const rows: Array<{ grain: string; value: string | number }> = await dataSource.query(
		placeholders(dataSource, `SELECT "grain", "value" FROM "usage_counter" ORDER BY "grain"`)
	);
	return rows.map((row) => ({ grain: row.grain, value: Number(row.value) }));
}

/** One token figure of a counter of the whole tenant: no organization, no subject. */
const tenantWideTokens = (value: number, at: Date = WEDNESDAY): IUsageMeterAddInput => ({
	tenantId: TENANT,
	subjectKind: UsageSubjectKindEnum.TENANT,
	metric: 'ai.tokens',
	unit: UsageUnitEnum.TOKENS,
	value,
	at
});

/** One token figure of an agent of the organization. */
const agentTokens = (subjectId: string, value: number, at: Date): IUsageMeterAddInput => ({
	tenantId: TENANT,
	organizationId: ORGANIZATION,
	subjectKind: UsageSubjectKindEnum.AGENT,
	subjectId,
	metric: 'ai.tokens',
	unit: UsageUnitEnum.TOKENS,
	value,
	at
});

/** A read of the agents' tokens of the organization. */
const agentRead = (grain: UsageGrainEnum, from: Date, overrides: Partial<IUsageMeterReadInput> = {}) => ({
	tenantId: TENANT,
	organizationId: ORGANIZATION,
	subjectKind: UsageSubjectKindEnum.AGENT,
	metric: 'ai.tokens',
	grain,
	from,
	...overrides
});

const isOnSqlite = !isPostgres() && !isMySQL();

describeWhen(isOnSqlite)('UsageMeterService on SQLite', () => {
	let dbPath: string;
	let dataSource: DataSource;
	let orm: MikroORM<BetterSqliteDriver>;

	beforeAll(async () => {
		dbPath = path.join(os.tmpdir(), `gauzy-usage-meter-${process.pid}-${Date.now()}.sqlite3`);
		dataSource = new DataSource({ type: 'better-sqlite3', database: dbPath, synchronize: false, logging: false });
		await dataSource.initialize();
		await dataSource.query('PRAGMA foreign_keys = ON');
		await buildSchema(dataSource, (table) => `CREATE TABLE "${table}" ("id" varchar PRIMARY KEY NOT NULL)`);

		orm = await MikroORM.init<BetterSqliteDriver>({
			driver: BetterSqliteDriver,
			dbName: dbPath,
			entities: [],
			discovery: { warnWhenNoEntities: false },
			allowGlobalContext: false
		});
	}, TIMEOUT);

	afterAll(async () => {
		await orm?.close(true);
		if (dataSource?.isInitialized) {
			await dataSource.destroy();
		}
		fs.rmSync(dbPath, { force: true });
	});

	afterEach(async () => {
		jest.restoreAllMocks();
		await dataSource.query(`DELETE FROM "usage_counter"`);
	});

	const typeOrmMeter = () =>
		meterOn(
			MultiORMEnum.TypeORM,
			typeOrmRepositoryOf(dataSource),
			unreachable<MikroOrmUsageCounterRepository>('MikroORM repository')
		);
	const mikroOrmMeter = () =>
		meterOn(
			MultiORMEnum.MikroORM,
			unreachable<TypeOrmUsageCounterRepository>('TypeORM repository'),
			new MikroOrmUsageCounterRepository(orm.em)
		);

	describe.each([
		['TypeORM', typeOrmMeter],
		['MikroORM', mikroOrmMeter]
	])('on %s', (_orm, meterOf) => {
		let meter: UsageMeterService;

		beforeEach(() => {
			meter = meterOf();
		});

		it('adds and reads per subject, metric and window', async () => {
			await meter.add(agentTokens(AGENT_MARIE, 3, WEDNESDAY));
			await meter.add(agentTokens(AGENT_MARIE, 2.5, SUNDAY));

			const days = await meter.read(agentRead(UsageGrainEnum.DAY, WEDNESDAY, { to: SUNDAY }));
			expect(days.map((counter) => [counter.windowStart, counter.value])).toEqual([
				['2026-11-25', 3],
				['2026-11-29', 2.5]
			]);

			const [week] = await meter.read(agentRead(UsageGrainEnum.WEEK, SUNDAY));
			expect(week).toEqual({
				tenantId: TENANT,
				organizationId: ORGANIZATION,
				subjectKind: UsageSubjectKindEnum.AGENT,
				subjectId: AGENT_MARIE,
				metric: 'ai.tokens',
				unit: UsageUnitEnum.TOKENS,
				grain: UsageGrainEnum.WEEK,
				windowStart: '2026-11-23',
				value: 5.5,
				firstAt: new Date('2026-11-25T10:15:30.000Z'),
				lastAt: SUNDAY
			});

			const months = await meter.read(agentRead(UsageGrainEnum.MONTH, WEDNESDAY));
			expect(months.map((counter) => [counter.windowStart, counter.value])).toEqual([['2026-11-01', 5.5]]);
		});

		it('starts a new week on Monday and a new month on the first, in UTC', async () => {
			await meter.add(agentTokens(AGENT_MARIE, 1, SUNDAY));
			await meter.add(agentTokens(AGENT_MARIE, 1, MONDAY));
			await meter.add(agentTokens(AGENT_MARIE, 1, DECEMBER));

			const weeks = await meter.read(agentRead(UsageGrainEnum.WEEK, SUNDAY, { to: DECEMBER }));
			expect(weeks.map((counter) => [counter.windowStart, counter.value])).toEqual([
				['2026-11-23', 1],
				['2026-11-30', 2]
			]);
			const months = await meter.read(agentRead(UsageGrainEnum.MONTH, SUNDAY, { to: DECEMBER }));
			expect(months.map((counter) => [counter.windowStart, counter.value])).toEqual([
				['2026-11-01', 2],
				['2026-12-01', 1]
			]);
		});

		it('keeps subjects, metrics, units, organizations and tenants apart', async () => {
			await meter.add(agentTokens(AGENT_MARIE, 3, WEDNESDAY));
			await meter.add(agentTokens(AGENT_LEO, 7, WEDNESDAY));
			await meter.add({ ...agentTokens(AGENT_MARIE, 0.42, WEDNESDAY), metric: 'ai.cost', unit: 'EUR' });
			await meter.add({ ...agentTokens(AGENT_MARIE, 11, WEDNESDAY), organizationId: null });
			await meter.add({
				...agentTokens(AGENT_MARIE, 13, WEDNESDAY),
				tenantId: OTHER_TENANT,
				organizationId: null
			});

			const marie = await meter.read(agentRead(UsageGrainEnum.DAY, WEDNESDAY, { subjectId: AGENT_MARIE }));
			expect(marie.map((counter) => counter.value)).toEqual([3]);

			const everyAgent = await meter.read(agentRead(UsageGrainEnum.DAY, WEDNESDAY));
			expect(everyAgent.map((counter) => [counter.subjectId, counter.value])).toEqual(
				expect.arrayContaining([
					[AGENT_MARIE, 3],
					[AGENT_LEO, 7]
				])
			);
			expect(everyAgent).toHaveLength(2);

			const cost = await meter.read(agentRead(UsageGrainEnum.DAY, WEDNESDAY, { metric: 'ai.cost', unit: 'EUR' }));
			expect(cost.map((counter) => [counter.unit, counter.value])).toEqual([['EUR', 0.42]]);

			const tenantWide = await meter.read(agentRead(UsageGrainEnum.DAY, WEDNESDAY, { organizationId: null }));
			expect(tenantWide.map((counter) => [counter.organizationId, counter.value])).toEqual([[null, 11]]);

			const whole = await meter.read(
				agentRead(UsageGrainEnum.DAY, WEDNESDAY, { organizationId: undefined, subjectId: AGENT_MARIE })
			);
			expect(whole.map((counter) => [counter.organizationId, counter.value])).toEqual([
				[null, 11],
				[ORGANIZATION, 3]
			]);

			const other = await meter.read(
				agentRead(UsageGrainEnum.DAY, WEDNESDAY, { tenantId: OTHER_TENANT, organizationId: undefined })
			);
			expect(other.map((counter) => [counter.tenantId, counter.value])).toEqual([[OTHER_TENANT, 13]]);
		});

		it('counts in the tenant of the request when the figure names none', async () => {
			jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(TENANT);
			await meter.add({ ...tenantWideTokens(4), tenantId: undefined });

			const read = agentRead(UsageGrainEnum.DAY, WEDNESDAY, {
				tenantId: undefined,
				subjectKind: UsageSubjectKindEnum.TENANT,
				organizationId: null
			});
			const counters = await meter.read(read);
			expect(counters.map((counter) => [counter.tenantId, counter.subjectId, counter.value])).toEqual([
				[TENANT, null, 4]
			]);
		});

		it('ends concurrent adds of a tenant-wide counter in one row per window holding their sum', async () => {
			const adds = Array.from({ length: CONCURRENT_ADDS }, () => meter.add(tenantWideTokens(1.5)));

			await Promise.all(adds);

			expect(await storedCounters(dataSource)).toEqual([
				{ grain: UsageGrainEnum.DAY, value: 30 },
				{ grain: UsageGrainEnum.MONTH, value: 30 },
				{ grain: UsageGrainEnum.WEEK, value: 30 }
			]);
		});

		it('refuses a figure it cannot count', async () => {
			const refused: IUsageMeterAddInput[] = [
				tenantWideTokens(Number.NaN),
				tenantWideTokens(Number.POSITIVE_INFINITY),
				tenantWideTokens(1, new Date('not a date')),
				{ ...tenantWideTokens(1), unit: 'eur' },
				{ ...tenantWideTokens(1), metric: ' ' },
				{ ...tenantWideTokens(1), metric: 'm'.repeat(97) },
				{ ...tenantWideTokens(1), subjectId: '*' },
				{ ...tenantWideTokens(1), subjectId: 's'.repeat(97) },
				{ ...tenantWideTokens(1), subjectKind: 'SOMEONE' as UsageSubjectKindEnum }
			];

			for (const input of refused) {
				await expect(meter.add(input)).rejects.toBeInstanceOf(BadRequestException);
			}
			expect(await storedCounters(dataSource)).toEqual([]);
		});

		it('refuses a value the counter would round or could not hold, and counts integer and nine-decimal values', async () => {
			const refused = [0.0000000004, 1.0000000001, -0.0000000001, 1e19, -1e19];
			for (const value of refused) {
				await expect(meter.add(tenantWideTokens(value))).rejects.toBeInstanceOf(BadRequestException);
			}
			expect(await storedCounters(dataSource)).toEqual([]);

			const nineDecimalAdds = Array.from({ length: 10 }, () => meter.add(tenantWideTokens(0.000000004)));
			await Promise.all(nineDecimalAdds);
			await meter.add(tenantWideTokens(12));

			const [month] = await meter.read({
				tenantId: TENANT,
				organizationId: null,
				subjectKind: UsageSubjectKindEnum.TENANT,
				subjectId: null,
				metric: 'ai.tokens',
				grain: UsageGrainEnum.MONTH,
				from: WEDNESDAY
			});
			expect(month.value).toBeCloseTo(12.00000004, 9);
		});

		it('refuses a figure or a read with no tenant outside a request', async () => {
			await expect(meter.add({ ...tenantWideTokens(1), tenantId: undefined })).rejects.toBeInstanceOf(
				BadRequestException
			);
			await expect(
				meter.read({ ...agentRead(UsageGrainEnum.DAY, WEDNESDAY), tenantId: undefined })
			).rejects.toBeInstanceOf(BadRequestException);
		});

		it('refuses a read that ends before it starts, or names no grain', async () => {
			await expect(meter.read(agentRead(UsageGrainEnum.DAY, SUNDAY, { to: WEDNESDAY }))).rejects.toBeInstanceOf(
				BadRequestException
			);
			await expect(meter.read(agentRead('YEAR' as UsageGrainEnum, WEDNESDAY))).rejects.toBeInstanceOf(
				BadRequestException
			);
		});

		it('refuses a manager of neither ORM', async () => {
			await expect(meter.add(tenantWideTokens(1), { manager: {} })).rejects.toBeInstanceOf(BadRequestException);
		});

		it('keeps one counter for ids written in either case, and answers them in lower case', async () => {
			await meter.add(agentTokens(AGENT_MARIE, 3, WEDNESDAY));
			await meter.add({
				...agentTokens(AGENT_MARIE.toUpperCase(), 4, WEDNESDAY),
				tenantId: TENANT.toUpperCase(),
				organizationId: ORGANIZATION.toUpperCase()
			});

			const counters = await meter.read(
				agentRead(UsageGrainEnum.DAY, WEDNESDAY, {
					tenantId: TENANT.toUpperCase(),
					organizationId: ORGANIZATION.toUpperCase(),
					subjectId: AGENT_MARIE.toUpperCase()
				})
			);
			expect(counters.map((counter) => [counter.tenantId, counter.organizationId, counter.subjectId])).toEqual([
				[TENANT, ORGANIZATION, AGENT_MARIE]
			]);
			expect(counters.map((counter) => counter.value)).toEqual([7]);
		});

		it('refuses a metric or a subject key spelled other than in lower-case ASCII, and ids that are not UUIDs', async () => {
			const purposeTokens = (subjectId: string, metric = 'ai.tokens'): IUsageMeterAddInput => ({
				...tenantWideTokens(1),
				subjectKind: UsageSubjectKindEnum.PURPOSE,
				subjectId,
				metric
			});
			const refused: IUsageMeterAddInput[] = [
				purposeTokens('Report'),
				purposeTokens('report ', 'ai.tokens'),
				purposeTokens('résumé'),
				purposeTokens('report', 'AI.tokens'),
				purposeTokens('report', 'ai tokens'),
				purposeTokens('report', 'ai.café'),
				{ ...tenantWideTokens(1), organizationId: 'acme' },
				{ ...tenantWideTokens(1), tenantId: 'acme' }
			];

			for (const input of refused) {
				await expect(meter.add(input)).rejects.toBeInstanceOf(BadRequestException);
			}
			await expect(
				meter.read(agentRead(UsageGrainEnum.DAY, WEDNESDAY, { subjectId: 'Report' }))
			).rejects.toBeInstanceOf(BadRequestException);
			expect(await storedCounters(dataSource)).toEqual([]);

			await meter.add(purposeTokens('admin.explain'));
			expect(await storedCounters(dataSource)).toHaveLength(3);
		});
	});

	/** A meter that can only write through the manager it is handed: both of its own repositories fail the case. */
	const managerOnlyMeter = (orm: MultiORMEnum) =>
		meterOn(
			orm,
			unreachable<TypeOrmUsageCounterRepository>('TypeORM repository'),
			unreachable<MikroOrmUsageCounterRepository>('MikroORM repository')
		);

	it('writes in the TypeORM transaction it is handed, and rolls back with it', async () => {
		const meter = managerOnlyMeter(MultiORMEnum.MikroORM);

		const rolledBack = dataSource.transaction(async (manager) => {
			await meter.add(tenantWideTokens(2), { manager });
			throw new Error('The usage entry failed.');
		});
		await expect(rolledBack).rejects.toThrow('The usage entry failed.');
		expect(await storedCounters(dataSource)).toEqual([]);

		await dataSource.transaction(async (manager) => {
			await meter.add(tenantWideTokens(2), { manager });
		});
		expect(await storedCounters(dataSource)).toHaveLength(3);
	});

	it('writes in the MikroORM transaction it is handed, and rolls back with it', async () => {
		const meter = managerOnlyMeter(MultiORMEnum.TypeORM);

		const rolledBack = orm.em.fork().transactional(async (em) => {
			await meter.add(tenantWideTokens(2), { manager: em });
			throw new Error('The usage entry failed.');
		});
		await expect(rolledBack).rejects.toThrow('The usage entry failed.');
		expect(await storedCounters(dataSource)).toEqual([]);

		await orm.em.fork().transactional(async (em) => {
			await meter.add(tenantWideTokens(2), { manager: em });
		});
		expect(await storedCounters(dataSource)).toHaveLength(3);
	});

	it('adds through both ORMs at once into the same counters, which both read the same', async () => {
		const typeOrm = typeOrmMeter();
		const mikroOrm = mikroOrmMeter();
		const adds = Array.from({ length: CONCURRENT_ADDS }, (_unused, index) => {
			if (index % 2 === 0) {
				return typeOrm.add(tenantWideTokens(1));
			}
			return mikroOrm.add(tenantWideTokens(1));
		});

		await Promise.all(adds);

		const read = {
			tenantId: TENANT,
			organizationId: null,
			subjectKind: UsageSubjectKindEnum.TENANT,
			subjectId: null,
			metric: 'ai.tokens',
			grain: UsageGrainEnum.MONTH,
			from: WEDNESDAY
		};
		const throughTypeOrm = await typeOrm.read(read);
		expect(throughTypeOrm.map((counter) => counter.value)).toEqual([CONCURRENT_ADDS]);
		expect(await mikroOrm.read(read)).toEqual(throughTypeOrm);
	});
});

/**
 * Concurrent adds of one tenant-wide counter from a pool of connections, on a real server. Builds the two tables the
 * counter's keys point to and the counter table in the empty database it is given, and drops them at the end.
 */
function describeConcurrentAddsOnServer(
	name: string,
	isConfigured: boolean,
	url: string | undefined,
	options: { type: 'postgres' | 'mysql'; fixtureDdl: (table: string) => string }
): void {
	describeWhen(isConfigured && Boolean(url))(`UsageMeterService on ${name}`, () => {
		let dataSource: DataSource;

		beforeAll(async () => {
			dataSource = new DataSource({ type: options.type, url, logging: false, synchronize: false, poolSize: 10 });
			await dataSource.initialize();
			await buildSchema(dataSource, options.fixtureDdl);
		}, TIMEOUT);

		afterAll(async () => {
			if (!dataSource?.isInitialized) {
				return;
			}
			await runMigration(dataSource, 'down');
			for (const table of ['organization', 'tenant']) {
				await dataSource.query(placeholders(dataSource, `DROP TABLE IF EXISTS "${table}"`));
			}
			await dataSource.destroy();
		}, TIMEOUT);

		it('ends concurrent adds of a tenant-wide counter in one row per window holding their sum', async () => {
			const meter = meterOn(
				MultiORMEnum.TypeORM,
				typeOrmRepositoryOf(dataSource),
				unreachable<MikroOrmUsageCounterRepository>('MikroORM repository')
			);
			const adds = Array.from({ length: CONCURRENT_ADDS }, () => meter.add(tenantWideTokens(1.5)));

			await Promise.all(adds);

			expect(await storedCounters(dataSource)).toEqual([
				{ grain: UsageGrainEnum.DAY, value: 30 },
				{ grain: UsageGrainEnum.MONTH, value: 30 },
				{ grain: UsageGrainEnum.WEEK, value: 30 }
			]);
		});
	});
}

describeConcurrentAddsOnServer('PostgreSQL', isPostgres(), process.env.GAUZY_MIGRATION_TEST_POSTGRES_URL, {
	type: 'postgres',
	fixtureDdl: (table) => `CREATE TABLE "${table}" ("id" uuid PRIMARY KEY NOT NULL)`
});

describeConcurrentAddsOnServer('MySQL', isMySQL(), process.env.GAUZY_MIGRATION_TEST_MYSQL_URL, {
	type: 'mysql',
	fixtureDdl: (table) => `CREATE TABLE \`${table}\` (\`id\` varchar(36) NOT NULL PRIMARY KEY) ENGINE=InnoDB`
});

/**
 * The statements the meter sends to MySQL, recorded. MySQL's default collation ignores case, so two spellings of one
 * key would add into one row there and into two on PostgreSQL and SQLite: every key reaches MySQL in its one spelling,
 * and a spelling that differs from it is refused before anything is sent.
 */
describe('UsageMeterService statements on MySQL', () => {
	const actualConfig = jest.requireActual('@gauzy/config');
	const isMySQLMock = isMySQL as unknown as jest.Mock;
	const isPostgresMock = isPostgres as unknown as jest.Mock;

	beforeEach(() => {
		isMySQLMock.mockReturnValue(true);
		isPostgresMock.mockReturnValue(false);
	});

	afterEach(() => {
		isMySQLMock.mockImplementation(actualConfig.isMySQL);
		isPostgresMock.mockImplementation(actualConfig.isPostgres);
	});

	/** A TypeORM manager that records each statement and its values, and answers no row. */
	const recordingManager = () => {
		const statements: Array<{ sql: string; parameters: unknown[] }> = [];
		const manager = Object.create(TypeOrmEntityManager.prototype) as TypeOrmEntityManager;
		const record = async (sql: string, parameters: unknown[]) => {
			statements.push({ sql, parameters });
			return [];
		};
		manager.query = record as unknown as TypeOrmEntityManager['query'];
		return { manager, statements };
	};

	/** A meter on TypeORM whose own repository runs on `manager`. */
	const meterOver = (manager: TypeOrmEntityManager) =>
		meterOn(
			MultiORMEnum.TypeORM,
			new TypeOrmUsageCounterRepository(new Repository(UsageCounter, manager)),
			unreachable<MikroOrmUsageCounterRepository>('MikroORM repository')
		);

	/** How many values of the statement are exactly `value`. */
	const occurrences = (parameters: unknown[], value: string) => parameters.filter((it) => it === value).length;

	it('sends the tenant, organization and subject of a figure in lower case', async () => {
		const { manager, statements } = recordingManager();

		await meterOver(manager).add({
			...agentTokens(AGENT_MARIE.toUpperCase(), 1, WEDNESDAY),
			tenantId: TENANT.toUpperCase(),
			organizationId: ORGANIZATION.toUpperCase()
		});

		expect(statements).toHaveLength(1);
		const [{ sql, parameters }] = statements;
		expect(sql).toContain('INSERT INTO `usage_counter`');
		expect(sql).toContain('ON DUPLICATE KEY UPDATE');
		// Three windows: the id columns once each, the organization and subject with their keys.
		expect(occurrences(parameters, TENANT)).toBe(3);
		expect(occurrences(parameters, ORGANIZATION)).toBe(6);
		expect(occurrences(parameters, AGENT_MARIE)).toBe(6);
		expect(occurrences(parameters, 'ai.tokens')).toBe(3);
		expect(occurrences(parameters, UsageUnitEnum.TOKENS)).toBe(3);
	});

	it('reads with the tenant, organization and subject in lower case', async () => {
		const { manager, statements } = recordingManager();

		await meterOver(manager).read(
			agentRead(UsageGrainEnum.DAY, WEDNESDAY, {
				tenantId: TENANT.toUpperCase(),
				organizationId: ORGANIZATION.toUpperCase(),
				subjectId: AGENT_MARIE.toUpperCase()
			})
		);

		const [{ sql, parameters }] = statements;
		expect(sql).toContain('FROM `usage_counter`');
		for (const id of [TENANT, ORGANIZATION, AGENT_MARIE]) {
			expect(occurrences(parameters, id)).toBe(1);
			expect(occurrences(parameters, id.toUpperCase())).toBe(0);
		}
	});

	it('sends nothing for a subject key or a metric that differs from its one spelling only by case', async () => {
		const { manager, statements } = recordingManager();
		const meter = meterOver(manager);
		const purpose = { ...tenantWideTokens(1), subjectKind: UsageSubjectKindEnum.PURPOSE };

		await expect(meter.add({ ...purpose, subjectId: 'Report' })).rejects.toBeInstanceOf(BadRequestException);
		await expect(meter.add({ ...purpose, subjectId: 'report', metric: 'AI.tokens' })).rejects.toBeInstanceOf(
			BadRequestException
		);
		expect(statements).toEqual([]);

		await meter.add({ ...purpose, subjectId: 'report' });
		expect(occurrences(statements[0].parameters, 'report')).toBe(6);
	});
});
