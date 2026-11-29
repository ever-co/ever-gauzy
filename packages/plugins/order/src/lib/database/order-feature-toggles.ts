// cspell:ignore randomblob
import { QueryRunner } from 'typeorm';
import { MigrationDialect, quoteIdentifierFor } from '@gauzy/core';

/**
 * The code the order routes are gated on, as text. A data step writes the value it shipped with, whatever the
 * plugin's constants say later.
 */
export const ORDER_FEATURE_CODE = 'FEATURE_ORDER';

/** The lock the order plugin's data steps take on PostgreSQL, where the API and the worker migrate at once. */
export const ORDER_MIGRATIONS_LOCK = 'gauzy-order:migrations';

/** The tenants a tenant-wide toggle is written for. */
export type OrderFeatureToggleTenants = 'tenantsUsingOrders' | 'everyLiveTenant';

const CODE_PARAMETER: Record<MigrationDialect, string> = { postgres: '$1', mysql: '?', sqlite: '?' };

const ENABLED: Record<MigrationDialect, string> = { postgres: 'true', mysql: '1', sqlite: '1' };

const DISABLED: Record<MigrationDialect, string> = { postgres: 'false', mysql: '0', sqlite: '0' };

const NEW_ID: Record<MigrationDialect, string> = {
	postgres: 'gen_random_uuid()',
	mysql: '(UUID())',
	sqlite: `(lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))))`
};

/**
 * The condition that holds when a tenant holds an order or a cart.
 *
 * A cart counts because checkout turns it into an order and the order streams follow that checkout, so a tenant
 * that sells through carts uses the order module even before its first order. Soft-deleted rows count as data.
 *
 * @param q Quotes an identifier for the dialect.
 * @param tenantId The tenant column the condition is correlated with, quoted.
 */
function tenantUsesOrders(q: (name: string) => string, tenantId: string): string {
	const holdsOrder = `EXISTS (SELECT 1 FROM ${q('order')} ${q('held_order')} WHERE ${q('held_order')}.${q('tenantId')} = ${tenantId})`;
	const holdsCart = `EXISTS (SELECT 1 FROM ${q('commerce_cart')} ${q('held_cart')} WHERE ${q('held_cart')}.${q('tenantId')} = ${tenantId})`;

	return `(${holdsOrder} OR ${holdsCart})`;
}

/**
 * Switches on every stored `FEATURE_ORDER` toggle of a tenant that uses orders, tenant-wide and per organization
 * alike.
 *
 * Until the order routes read the code, a toggle stored off changed nothing for such a tenant: its orders kept
 * answering. Switching the toggle on keeps them answering once the routes do read it. A soft-deleted toggle is left
 * alone because the feature resolution never reads it.
 */
export async function enableStoredOrderFeatureToggles(
	queryRunner: QueryRunner,
	dialect: MigrationDialect
): Promise<void> {
	const q = (name: string) => quoteIdentifierFor(dialect, name);
	const toggleTenant = `${q('feature_organization')}.${q('tenantId')}`;

	await queryRunner.query(
		`UPDATE ${q('feature_organization')} SET ${q('isEnabled')} = ${ENABLED[dialect]}, ${q('updatedAt')} = CURRENT_TIMESTAMP ` +
			`WHERE ${q('isEnabled')} = ${DISABLED[dialect]} ` +
			`AND ${q('deletedAt')} IS NULL ` +
			`AND ${q('featureId')} IN (SELECT ${q('id')} FROM ${q('feature')} WHERE ${q('code')} = ${CODE_PARAMETER[dialect]}) ` +
			`AND ${tenantUsesOrders(q, toggleTenant)}`,
		[ORDER_FEATURE_CODE]
	);
}

/**
 * Writes an enabled tenant-wide `FEATURE_ORDER` toggle for each tenant that has no live one.
 *
 * Without a tenant-wide row, an organization with no toggle of its own resolves to the deployment's configured
 * state, which is off for this code, rather than to the catalogue default a new tenant is given. A toggle already
 * stored, at either scope and in either state, is never changed here.
 *
 * @param tenants Whether the tenants that use orders, or every tenant that is not soft-deleted, get the row.
 */
export async function addTenantOrderFeatureToggles(
	queryRunner: QueryRunner,
	dialect: MigrationDialect,
	tenants: OrderFeatureToggleTenants
): Promise<void> {
	const q = (name: string) => quoteIdentifierFor(dialect, name);
	const tenantId = `${q('tenant')}.${q('id')}`;
	const tenantFilter: Record<OrderFeatureToggleTenants, string> = {
		tenantsUsingOrders: `AND ${tenantUsesOrders(q, tenantId)} `,
		everyLiveTenant: `AND ${q('tenant')}.${q('deletedAt')} IS NULL `
	};

	await queryRunner.query(
		`INSERT INTO ${q('feature_organization')} (${q('id')}, ${q('tenantId')}, ${q('featureId')}, ${q('isEnabled')}) ` +
			`SELECT ${NEW_ID[dialect]}, ${tenantId}, ${q('feature')}.${q('id')}, ${ENABLED[dialect]} ` +
			`FROM ${q('tenant')}, ${q('feature')} ` +
			`WHERE ${q('feature')}.${q('code')} = ${CODE_PARAMETER[dialect]} ` +
			tenantFilter[tenants] +
			`AND NOT EXISTS (SELECT 1 FROM ${q('feature_organization')} ${q('toggle')} ` +
			`WHERE ${q('toggle')}.${q('featureId')} = ${q('feature')}.${q('id')} ` +
			`AND ${q('toggle')}.${q('tenantId')} = ${tenantId} ` +
			`AND ${q('toggle')}.${q('organizationId')} IS NULL ` +
			`AND ${q('toggle')}.${q('deletedAt')} IS NULL)`,
		[ORDER_FEATURE_CODE]
	);
}
