import { QueryRunner } from 'typeorm';
import {
	addForeignKeyIfMissing,
	createIndexIfMissing,
	dropTableIfExists,
	MigrationColumnType,
	MigrationDialect,
	MigrationForeignKeySpec,
	MigrationIndexSpec,
	quoteIdentifierFor,
	sqliteTenantOrganizationForeignKeys,
	tenantOrganizationBaseColumns,
	tenantOrganizationBaseIndexes,
	tenantOrganizationForeignKeys
} from '@gauzy/core';

/** One column of a report builder table besides the tenant and organization base columns. */
export interface IReportBuilderColumn {
	readonly name: string;
	readonly type: MigrationColumnType;
}

/** A report builder table: its own columns, indexes and foreign keys, beside those of the base entity. */
export interface IReportBuilderTable {
	readonly table: string;
	/** The prefix of its index and constraint names. */
	readonly prefix: string;
	readonly columns: readonly IReportBuilderColumn[];
	readonly indexes: readonly MigrationIndexSpec[];
	readonly foreignKeys: readonly MigrationForeignKeySpec[];
}

/** A reference to a row (a user, a role, a dashboard, a row of the plugin's own tables). */
export function idColumn(required: boolean): MigrationColumnType {
	return withNullability({ postgres: 'uuid', mysql: 'varchar(36)', sqlite: 'varchar' }, required);
}

export function varcharColumn(length: number, required: boolean): MigrationColumnType {
	const type = `varchar(${length})`;
	return withNullability({ postgres: type, mysql: type, sqlite: type }, required);
}

/** JSON and long text: `text`, and `longtext` on MySQL, whose `text` holds 64 KB at most. */
export function textColumn(required: boolean): MigrationColumnType {
	return withNullability({ postgres: 'text', mysql: 'longtext', sqlite: 'text' }, required);
}

export function integerColumn(required: boolean): MigrationColumnType {
	return withNullability({ postgres: 'integer', mysql: 'int', sqlite: 'integer' }, required);
}

/** A whole number that starts at `initial`. */
export function countColumn(initial: number): MigrationColumnType {
	return {
		postgres: `integer NOT NULL DEFAULT ${initial}`,
		mysql: `int NOT NULL DEFAULT ${initial}`,
		sqlite: `integer NOT NULL DEFAULT (${initial})`
	};
}

export function timestampColumn(): MigrationColumnType {
	return { postgres: 'TIMESTAMP', mysql: 'datetime(6) NULL', sqlite: 'datetime' };
}

/** A flag that starts `false`. */
export function flagColumn(): MigrationColumnType {
	return {
		postgres: 'boolean NOT NULL DEFAULT false',
		mysql: 'tinyint NOT NULL DEFAULT 0',
		sqlite: 'boolean NOT NULL DEFAULT (0)'
	};
}

/** A value of a closed list that starts at `initial`. */
export function stateColumn(length: number, initial: string): MigrationColumnType {
	const type = `varchar(${length}) NOT NULL DEFAULT '${initial}'`;
	return { postgres: type, mysql: type, sqlite: type };
}

function withNullability(type: MigrationColumnType, required: boolean): MigrationColumnType {
	if (required) {
		return {
			postgres: `${type.postgres} NOT NULL`,
			mysql: `${type.mysql} NOT NULL`,
			sqlite: `${type.sqlite} NOT NULL`
		};
	}
	return { postgres: type.postgres, mysql: `${type.mysql} NULL`, sqlite: type.sqlite };
}

/** The table's own columns as the dialect's `CREATE TABLE` spells them. */
function ownColumns(dialect: MigrationDialect, spec: IReportBuilderTable): string {
	return spec.columns
		.map((column) => `${quoteIdentifierFor(dialect, column.name)} ${column.type[dialect]}`)
		.join(', ');
}

/** SQLite declares foreign keys inside `CREATE TABLE` only. */
function sqliteForeignKeyClauses(spec: IReportBuilderTable): string[] {
	const clauses = [sqliteTenantOrganizationForeignKeys(spec.prefix)];
	for (const foreignKey of spec.foreignKeys) {
		const name = quoteIdentifierFor('sqlite', foreignKey.name);
		const column = quoteIdentifierFor('sqlite', foreignKey.column);
		const references = quoteIdentifierFor('sqlite', foreignKey.references);
		clauses.push(
			`CONSTRAINT ${name} FOREIGN KEY (${column}) REFERENCES ${references} ("id") ON DELETE ${foreignKey.onDelete} ON UPDATE NO ACTION`
		);
	}
	return clauses;
}

function createTableStatement(dialect: MigrationDialect, spec: IReportBuilderTable): string {
	const table = quoteIdentifierFor(dialect, spec.table);
	const columns = `${tenantOrganizationBaseColumns(dialect)}, ${ownColumns(dialect, spec)}`;
	if (dialect === 'postgres') {
		const primaryKey = quoteIdentifierFor(dialect, `PK_${spec.prefix}`);
		return `CREATE TABLE IF NOT EXISTS ${table} (${columns}, CONSTRAINT ${primaryKey} PRIMARY KEY ("id"))`;
	}
	if (dialect === 'mysql') {
		return `CREATE TABLE IF NOT EXISTS ${table} (${columns}, PRIMARY KEY (\`id\`)) ENGINE=InnoDB`;
	}
	return `CREATE TABLE IF NOT EXISTS ${table} (${columns}, ${sqliteForeignKeyClauses(spec).join(', ')})`;
}

/**
 * Creates the table with the base entity's columns, indexes and foreign keys and its own, each only when it is
 * missing, so running the migration again issues no DDL.
 */
export async function createReportBuilderTable(
	queryRunner: QueryRunner,
	dialect: MigrationDialect,
	spec: IReportBuilderTable
): Promise<void> {
	await queryRunner.query(createTableStatement(dialect, spec));
	for (const index of [...tenantOrganizationBaseIndexes(spec.prefix), ...spec.indexes]) {
		await createIndexIfMissing(queryRunner, spec.table, index);
	}
	for (const foreignKey of [...tenantOrganizationForeignKeys(spec.prefix), ...spec.foreignKeys]) {
		await addForeignKeyIfMissing(queryRunner, spec.table, foreignKey);
	}
}

/** Drops the tables in reverse order, so a table goes before the table its foreign keys name. */
export async function dropReportBuilderTables(
	queryRunner: QueryRunner,
	specs: readonly IReportBuilderTable[]
): Promise<void> {
	for (const spec of [...specs].reverse()) {
		await dropTableIfExists(queryRunner, spec.table);
	}
}
