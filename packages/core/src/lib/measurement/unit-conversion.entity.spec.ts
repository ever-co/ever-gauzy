// Must stay first: loads the entity graph before anything else pulls an entity.
import 'reflect-metadata';
import '../core/entities/internal';

import { getMetadataArgsStorage } from 'typeorm';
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

	it('keeps one live conversion per organization, scope and unit', () => {
		const index = getMetadataArgsStorage().indices.find(
			(entry) => entry.target === UnitConversion && entry.name === 'UQ_unit_conversion_scope_unit'
		);

		expect(index?.columns).toEqual(['organizationId', 'scopeKey', 'unitId']);
		expect(index?.unique).toBe(true);
		expect(index?.where).toBe('"deletedAt" IS NULL');
	});
});
