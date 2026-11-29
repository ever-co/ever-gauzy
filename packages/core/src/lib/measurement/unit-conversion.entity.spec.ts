// Must stay first: loads the entity graph before anything else pulls an entity.
import 'reflect-metadata';
import '../core/entities/internal';

import { Type } from '@mikro-orm/core';
import { ColumnOptions, getMetadataArgsStorage, ValueTransformer } from 'typeorm';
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
		const options = columnOf('factor')?.options as ColumnOptions;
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
});
