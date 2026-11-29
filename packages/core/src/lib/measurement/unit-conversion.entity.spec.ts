// Must stay first: loads the entity graph before anything else pulls an entity.
import 'reflect-metadata';
import '../core/entities/internal';

import { BadRequestException } from '@nestjs/common';
import { BetterSqliteDriver } from '@mikro-orm/better-sqlite';
import { Entity as MikroOrmEntity, MikroORM, PrimaryKey, Property, Type } from '@mikro-orm/core';
import {
	Column,
	ColumnOptions,
	DataSource,
	Entity,
	getMetadataArgsStorage,
	PrimaryColumn,
	ValueTransformer
} from 'typeorm';
import { parseMikroOrmColumnOptions } from '../core/decorators/entity/column.helper';
import { coreEntities } from '../core/entities';
import { UnitConversion } from './unit-conversion.entity';

/**
 * The item and organization unit conversions: the table `ExtendItemMasterColumns1791000022900` creates, mapped for
 * both ORMs with one live conversion per organization, scope and unit.
 */
describe('UnitConversion', () => {
	const columnOf = (propertyName: string) =>
		getMetadataArgsStorage().columns.find(
			(column) => column.target === UnitConversion && column.propertyName === propertyName
		);

	/** The options of a mapped column; a column the entity no longer maps fails here by name, not with a TypeError. */
	const optionsOf = (propertyName: string): ColumnOptions => {
		const column = columnOf(propertyName);
		if (!column) {
			throw new Error(`UnitConversion maps no "${propertyName}" column.`);
		}
		return column.options;
	};

	it('is registered with the ORMs on the unit_conversion table', () => {
		const table = getMetadataArgsStorage().tables.find((entry) => entry.target === UnitConversion);

		expect(coreEntities).toContain(UnitConversion);
		expect(table?.name).toBe('unit_conversion');
	});

	it('requires the unit, the factor and the scope, and leaves the item and the variant optional', () => {
		expect(columnOf('unitId')?.options.nullable).toBeFalsy();
		expect(columnOf('factor')?.options).toMatchObject({ type: 'numeric', precision: 24, scale: 12 });
		expect(columnOf('factor')?.options.nullable).toBeFalsy();
		expect(columnOf('scopeKey')?.options).toMatchObject({ type: 'varchar', length: 48 });
		expect(columnOf('productId')?.options.nullable).toBe(true);
		expect(columnOf('variantId')?.options.nullable).toBe(true);
		expect(columnOf('isWholeNumber')?.options.nullable).toBe(true);
	});

	it('stores and reads a factor beyond the precision of a number digit for digit, on both ORMs', () => {
		const factor = '123456789012.123456789012';
		expect(columnOf('factor')).toBeDefined();
		const options = optionsOf('factor');
		const typeOrm = options.transformer as ValueTransformer;
		const mikroOrm = parseMikroOrmColumnOptions({ type: options.type, options: { ...options } }).type as Type;

		expect(typeOrm.to(factor)).toBe(factor);
		expect(typeOrm.from(factor)).toBe(factor);
		expect(mikroOrm.convertToDatabaseValue(factor, undefined as never)).toBe(factor);
		expect(mikroOrm.convertToJSValue(factor, undefined as never)).toBe(factor);
		expect(mikroOrm.getColumnType(undefined as never, undefined as never)).toBe('numeric(24,12)');
	});

	it('keeps one live conversion per organization, scope and unit', () => {
		const index = getMetadataArgsStorage().indices.find(
			(entry) => entry.target === UnitConversion && entry.name === 'UQ_unit_conversion_scope_unit'
		);

		expect(index?.columns).toEqual(['organizationId', 'scopeKey', 'unitId']);
		expect(index?.unique).toBe(true);
		expect(index?.where).toBe('"deletedAt" IS NULL');
	});

	/**
	 * A table holding only the factor, mapped with the options of the entity's own column: the whole entity would
	 * pull the tenant and organization graph in. SQLite's numeric columns keep about fifteen significant digits, so the
	 * largest factor the column accepts is stored as `1000000000000`, one integer digit beyond the column. MikroORM
	 * passes every value it reads back through `to()` to compare it later, so a read `to()` refuses fails the query.
	 */
	describe('saved and read on SQLite', () => {
		const BOUNDARY_FACTOR = '999999999999.999999999999';
		const BEYOND_COLUMN_FACTOR = '1000000000000';
		const factorOptions = optionsOf('factor');

		@Entity('unit_conversion_factor_fixture')
		class TypeOrmFactorFixture {
			@PrimaryColumn({ type: 'varchar' })
			id!: string;

			@Column(factorOptions)
			factor!: string;
		}

		@MikroOrmEntity({ tableName: 'unit_conversion_factor_fixture' })
		class MikroOrmFactorFixture {
			@PrimaryKey({ type: 'string' })
			id!: string;

			@Property(parseMikroOrmColumnOptions({ type: factorOptions.type, options: { ...factorOptions } }) as object)
			factor!: string;
		}

		describe('through TypeORM', () => {
			let dataSource: DataSource;

			beforeAll(async () => {
				dataSource = new DataSource({
					type: 'better-sqlite3',
					database: ':memory:',
					entities: [TypeOrmFactorFixture],
					synchronize: true,
					logging: false
				});
				await dataSource.initialize();
			});

			afterAll(async () => {
				await dataSource?.destroy();
			});

			it('reads the largest factor back as it was saved, though SQLite stored it rounded', async () => {
				const repository = dataSource.getRepository(TypeOrmFactorFixture);
				await repository.save({ id: 'boundary', factor: BOUNDARY_FACTOR });

				const [stored] = await dataSource.query(
					'SELECT "factor" FROM "unit_conversion_factor_fixture" WHERE "id" = ?',
					['boundary']
				);
				const loaded = await repository.findOneByOrFail({ id: 'boundary' });

				expect(stored.factor).toBe(1000000000000);
				expect(loaded.factor).toBe(BOUNDARY_FACTOR);
			});

			it('still refuses to store a factor beyond the column', async () => {
				const repository = dataSource.getRepository(TypeOrmFactorFixture);

				await expect(repository.save({ id: 'beyond', factor: BEYOND_COLUMN_FACTOR })).rejects.toThrow(
					BadRequestException
				);
			});
		});

		describe('through MikroORM', () => {
			let orm: MikroORM;

			beforeAll(async () => {
				orm = await MikroORM.init({
					driver: BetterSqliteDriver,
					dbName: ':memory:',
					entities: [MikroOrmFactorFixture],
					allowGlobalContext: true,
					discovery: { warnWhenNoEntities: false }
				});
				await orm.schema.createSchema();
			});

			afterAll(async () => {
				await orm?.close(true);
			});

			it('reads the largest factor back as it was saved, though SQLite stored it rounded', async () => {
				const em = orm.em.fork();
				em.persist(em.create(MikroOrmFactorFixture, { id: 'boundary', factor: BOUNDARY_FACTOR }));
				await em.flush();
				em.clear();

				const loaded = await em.findOneOrFail(MikroOrmFactorFixture, { id: 'boundary' });

				expect(loaded.factor).toBe(BOUNDARY_FACTOR);
			});

			it('still refuses to store a factor beyond the column', async () => {
				const storeBeyondColumn = async () => {
					const em = orm.em.fork();
					em.persist(em.create(MikroOrmFactorFixture, { id: 'beyond', factor: BEYOND_COLUMN_FACTOR }));
					await em.flush();
				};

				await expect(storeBeyondColumn()).rejects.toThrow(BadRequestException);
			});
		});
	});
});
