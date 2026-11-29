import { QueryRunner } from 'typeorm';
import { quoteIdentifierFor } from '@gauzy/core';

/** How a dialect quotes a name, writes a positional parameter and stores "on" in a boolean column. */
export interface IMigrationSql {
	readonly quote: (name: string) => string;
	readonly parameter: (position: number) => string;
	readonly enabled: string;
}

/** PostgreSQL has a boolean type and numbered parameters. */
export const POSTGRES_SQL: IMigrationSql = {
	quote: (name: string) => quoteIdentifierFor('postgres', name),
	parameter: (position: number) => `$${position}`,
	enabled: 'true'
};

/** MySQL stores a boolean as 1. */
export const MYSQL_SQL: IMigrationSql = {
	quote: (name: string) => quoteIdentifierFor('mysql', name),
	parameter: () => '?',
	enabled: '1'
};

/** SQLite stores a boolean as 1. */
export const SQLITE_SQL: IMigrationSql = {
	quote: (name: string) => quoteIdentifierFor('sqlite', name),
	parameter: () => '?',
	enabled: '1'
};

/**
 * Whether the feature catalogue and toggle tables exist: a database that holds only this plugin's tables has
 * neither.
 */
export async function hasFeatureTables(queryRunner: QueryRunner): Promise<boolean> {
	const hasFeatureTable = await queryRunner.hasTable('feature');
	const hasToggleTable = await queryRunner.hasTable('feature_organization');

	return hasFeatureTable && hasToggleTable;
}
