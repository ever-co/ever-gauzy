/**
 * The sign-in facts reader on MikroORM, over the kernel's own CRUD base and an in-memory better-sqlite3 store.
 *
 * The platform maps a relation id (`employee.userId`) as a `persist: false` mirror of its relation on MikroORM: a load
 * that names the mirror in its fields leaves it unset, so the reader must load the rows whole. `@gauzy/core` is the
 * CRUD base and stand-ins for the services the reader is typed with: its barrel boots the whole application.
 */
jest.mock('@gauzy/core', () => ({
	CrudService: jest.requireActual('@gauzy/core/src/lib/core/crud/crud.service').CrudService,
	MikroOrmBaseEntityRepository: jest.requireActual(
		'@gauzy/core/src/lib/core/repository/mikro-orm-base-entity.repository'
	).MikroOrmBaseEntityRepository,
	UserService: class UserService {},
	EmployeeService: class EmployeeService {},
	InviteService: class InviteService {}
}));

import { EntityCaseNamingStrategy, EntitySchema, MikroORM } from '@mikro-orm/core';
import { BetterSqliteDriver } from '@mikro-orm/better-sqlite';
import { EmployeeKindEnum } from '@gauzy/contracts';
import { CrudService, MikroOrmBaseEntityRepository } from '@gauzy/core';
import { AdminUserFactsReader } from './admin-user-facts.reader';

const MARIE = 'user-marie';
const ROBOT = 'user-robot';

class SpecUser {
	id!: string;
	firstName?: string;
	lastName?: string;
}

class SpecEmployee {
	id!: string;
	kind!: string;
	user?: unknown;
	userId?: string;
}

const SCHEMAS = [
	new EntitySchema<SpecUser>({
		class: SpecUser,
		tableName: 'user',
		properties: {
			id: { type: 'string', primary: true },
			firstName: { type: 'string', nullable: true },
			lastName: { type: 'string', nullable: true }
		}
	}),
	new EntitySchema<SpecEmployee>({
		class: SpecEmployee,
		tableName: 'employee',
		properties: {
			id: { type: 'string', primary: true },
			kind: { type: 'string' },
			user: { kind: 'm:1', entity: () => SpecUser, joinColumn: 'userId', nullable: true } as never,
			userId: { type: 'string', persist: false, nullable: true }
		}
	})
];

/** A store read through the kernel's CRUD base, as the core employee service reads its table. */
class SpecEmployeeStore extends CrudService<SpecEmployee> {}

describe('AdminUserFactsReader on MikroORM', () => {
	let orm: MikroORM;
	let employees: SpecEmployeeStore;

	beforeAll(async () => {
		orm = await MikroORM.init<BetterSqliteDriver>({
			driver: BetterSqliteDriver,
			dbName: ':memory:',
			entities: SCHEMAS,
			namingStrategy: EntityCaseNamingStrategy,
			allowGlobalContext: true
		});
		await orm.schema.createSchema();
		const connection = orm.em.getConnection();
		await connection.execute(
			`INSERT INTO "user" (id, firstName) VALUES ('${MARIE}', 'Marie'), ('${ROBOT}', 'Ledger')`
		);
		await connection.execute(
			`INSERT INTO employee (id, kind, userId) VALUES ('e-marie', '${EmployeeKindEnum.HUMAN}', '${MARIE}'), ` +
				`('e-robot', '${EmployeeKindEnum.AGENT}', '${ROBOT}')`
		);
		const repository = new MikroOrmBaseEntityRepository(orm.em.fork() as never, SpecEmployee);
		employees = new SpecEmployeeStore({} as never, repository as never);
	});

	afterAll(async () => {
		await orm?.close(true);
	});

	beforeEach(() => {
		jest.spyOn(CrudService.prototype, 'ormType', 'get').mockReturnValue('mikro-orm' as never);
	});

	afterEach(() => jest.restoreAllMocks());

	it('finds the user of an agent employee by the id its relation holds', async () => {
		const reader = new AdminUserFactsReader({} as never, employees as never, {} as never);

		const agents = await reader.agentUserIds([MARIE, ROBOT]);

		expect(agents).toEqual([ROBOT]);
	});
});
