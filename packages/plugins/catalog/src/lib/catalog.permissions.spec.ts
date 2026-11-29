import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PermissionsEnum } from '@gauzy/contracts';
import { CATALOG_PERMISSION_VALUES, CATALOG_PERMISSIONS } from './catalog.permissions';

/**
 * The item master permissions are contributions of this plugin, granted to administrators of a new tenant, and
 * nothing that guards a route today changes because of them.
 */

const ADMINISTRATORS = ['SUPER_ADMIN', 'ADMIN'];
const CORE_SOURCE = join(__dirname, '../../../../core/src/lib');

/** The `/products` and `/product-variants` controllers, with the permissions their routes carry today. */
const CORE_ITEM_CONTROLLERS: Array<[string, string[]]> = [
	['product/product.controller.ts', ['ORG_INVENTORY_PRODUCT_EDIT', 'ORG_INVENTORY_VIEW', 'PRODUCTS_BULK_IMPORT']],
	['product-variant/product-variant.controller.ts', ['ORG_INVENTORY_PRODUCT_EDIT']]
];

/** The contribution of one value. */
function contributionOf(value: string) {
	return CATALOG_PERMISSIONS.find((contribution) => contribution.value === value);
}

/** Every permission a controller source names inside `@Permissions(...)`. */
function guardedPermissionsOf(file: string): string[] {
	const source = readFileSync(file, 'utf8');
	const declarations = [...source.matchAll(/@Permissions\(([^)]*)\)/g)].map((match) => match[1]);
	const members = declarations.flatMap((declaration) => [...declaration.matchAll(/PermissionsEnum\.(\w+)/g)]);

	return [...new Set(members.map((member) => member[1]))].sort();
}

describe('catalog permissions', () => {
	it.each([CATALOG_PERMISSION_VALUES.PRODUCTS_MERGE, CATALOG_PERMISSION_VALUES.CATALOG_SETTINGS_EDIT])(
		'contributes %s for the administrators of a new tenant',
		(value) => {
			const contribution = contributionOf(value);

			expect(contribution?.label).toBeTruthy();
			expect(contribution?.description).toBeTruthy();
			expect(contribution?.defaultFor).toEqual(ADMINISTRATORS);
		}
	);

	it('keeps the item master values apart from the platform permissions', () => {
		const builtIn = new Set<string>(Object.values(PermissionsEnum));

		expect(builtIn.has(CATALOG_PERMISSION_VALUES.PRODUCTS_MERGE)).toBe(false);
		expect(builtIn.has(CATALOG_PERMISSION_VALUES.CATALOG_SETTINGS_EDIT)).toBe(false);
	});

	it('contributes every value once', () => {
		const values = CATALOG_PERMISSIONS.map((contribution) => contribution.value);

		expect(new Set(values).size).toBe(values.length);
		expect([...values].sort()).toEqual(Object.values(CATALOG_PERMISSION_VALUES).sort());
	});

	it('keeps the holders of the permissions contributed before', () => {
		const holders = Object.fromEntries(
			CATALOG_PERMISSIONS.map((contribution) => [contribution.value, contribution.defaultFor])
		);

		expect(holders).toMatchObject({
			PRODUCTS_VIEW: ADMINISTRATORS,
			PRODUCTS_EDIT: ADMINISTRATORS,
			PRODUCTS_DELETE: ADMINISTRATORS,
			PRODUCTS_BULK_IMPORT: ['SUPER_ADMIN'],
			COLLECTIONS_VIEW: ADMINISTRATORS,
			COLLECTIONS_CREATE: ADMINISTRATORS,
			COLLECTIONS_EDIT: ADMINISTRATORS,
			COLLECTIONS_DELETE: ADMINISTRATORS
		});
	});

	it.each(CORE_ITEM_CONTROLLERS)('leaves the permissions of %s as they are', (file, permissions) => {
		expect(guardedPermissionsOf(join(CORE_SOURCE, file))).toEqual(permissions);
	});
});
