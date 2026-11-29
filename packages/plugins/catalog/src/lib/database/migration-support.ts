import { QueryRunner } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { MigrationDialect, migrationDialect, quoteIdentifierFor } from '@gauzy/core';

/** How a dialect quotes a name, writes a positional parameter and stores "on" and "off" in a boolean column. */
export interface IMigrationSql {
	readonly quote: (name: string) => string;
	readonly parameter: (position: number) => string;
	readonly enabled: string;
	readonly disabled: string;
}

/** The tenant-wide toggle row of one feature for one tenant, in the state a boolean literal of the dialect states. */
export interface ITenantWideToggle {
	readonly featureId: string;
	readonly tenantId: string;
	readonly state: string;
}

/** PostgreSQL has a boolean type and numbered parameters. */
export const POSTGRES_SQL: IMigrationSql = {
	quote: (name: string) => quoteIdentifierFor('postgres', name),
	parameter: (position: number) => `$${position}`,
	enabled: 'true',
	disabled: 'false'
};

/** MySQL stores a boolean as 1 or 0. */
export const MYSQL_SQL: IMigrationSql = {
	quote: (name: string) => quoteIdentifierFor('mysql', name),
	parameter: () => '?',
	enabled: '1',
	disabled: '0'
};

/** SQLite stores a boolean as 1 or 0. */
export const SQLITE_SQL: IMigrationSql = {
	quote: (name: string) => quoteIdentifierFor('sqlite', name),
	parameter: () => '?',
	enabled: '1',
	disabled: '0'
};

/** The conventions of the dialect the connection runs on. */
export function migrationSqlOf(queryRunner: QueryRunner): IMigrationSql {
	const conventions: Record<MigrationDialect, IMigrationSql> = {
		postgres: POSTGRES_SQL,
		mysql: MYSQL_SQL,
		sqlite: SQLITE_SQL
	};

	return conventions[migrationDialect(queryRunner)];
}

/**
 * Whether the feature catalogue and toggle tables exist: a database that holds only this plugin's tables has
 * neither.
 */
export async function hasFeatureTables(queryRunner: QueryRunner): Promise<boolean> {
	const hasFeatureTable = await queryRunner.hasTable('feature');
	const hasToggleTable = await queryRunner.hasTable('feature_organization');

	return hasFeatureTable && hasToggleTable;
}

/** Every live tenant that has no live tenant-wide toggle row for the feature. */
export async function findLiveTenantsWithoutTenantWideToggle(
	queryRunner: QueryRunner,
	sql: IMigrationSql,
	featureId: string
): Promise<string[]> {
	const { quote, parameter } = sql;
	const tenantId = `${quote('tenant')}.${quote('id')}`;
	const toggles = quote('feature_organization');
	const tenantWideToggle = [
		`${toggles}.${quote('featureId')} = ${parameter(1)}`,
		`${toggles}.${quote('tenantId')} = ${tenantId}`,
		`${toggles}.${quote('organizationId')} IS NULL`,
		`${toggles}.${quote('deletedAt')} IS NULL`
	].join(' AND ');
	const rows: Array<{ id: string }> = await queryRunner.query(
		`SELECT ${tenantId} FROM ${quote('tenant')} WHERE ${quote('tenant')}.${quote('deletedAt')} IS NULL AND NOT EXISTS (SELECT 1 FROM ${toggles} WHERE ${tenantWideToggle})`,
		[featureId]
	);

	return rows.map((row) => row.id);
}

/** Writes the tenant-wide toggle row of a feature for a tenant. */
export async function insertTenantWideToggle(
	queryRunner: QueryRunner,
	sql: IMigrationSql,
	toggle: ITenantWideToggle
): Promise<void> {
	const { quote, parameter } = sql;
	const columns = ['id', 'tenantId', 'featureId', 'isEnabled'].map(quote).join(', ');

	await queryRunner.query(
		`INSERT INTO ${quote('feature_organization')} (${columns}) VALUES (${parameter(1)}, ${parameter(2)}, ${parameter(3)}, ${toggle.state})`,
		[randomUUID(), toggle.tenantId, toggle.featureId]
	);
}
