import { MigrationInterface, QueryRunner } from 'typeorm';
import { randomUUID } from 'node:crypto';
import * as chalk from 'chalk';
import { lockMigrations, MigrationDialect, migrationDialect, quoteIdentifierFor } from '@gauzy/core';

/** The code the fulfilment routes start reading, as text: a data step keeps the value it shipped with. */
const FULFILLMENT_FEATURE_CODE = 'FEATURE_FULFILLMENT';

/**
 * The tables whose rows mean a tenant uses fulfilment. A fulfilment line and a variant attachment are deleted with
 * the fulfilment or the profile they belong to, so their parents are enough.
 */
const FULFILLMENT_TABLES: readonly string[] = ['fulfillment', 'shipping_option', 'shipping_profile'];

/** The statements of the step: the three dialects differ only in how a name is quoted and a parameter is written. */
interface IFulfillmentToggleStatements {
	findFeature: string;
	enableStoredToggles: string;
	tenantsWithoutToggle: string;
	insertToggle: string;
}

/**
 * Switches `FEATURE_FULFILLMENT` on for every tenant that holds fulfilments, shipping options or shipping profiles,
 * before the fulfilment routes start reading it.
 *
 * Until now no fulfilment route read the code, so a tenant whose toggle was off or missing kept every route. For a
 * tenant with that data, every live toggle of the code, tenant-wide and per organization, is switched on, and a
 * tenant-wide enabled toggle is written when it has none. Soft-deleted rows count, because the recover routes bring
 * them back.
 *
 * A tenant without fulfilment data keeps its toggles as they are. One without a toggle stays off, which is the
 * catalogue default of this code, so no tenant-wide row is written for it.
 *
 * Running it again changes nothing: every toggle it would switch is on and every row it would write exists.
 */
export class EnableFulfillmentForActiveTenants1791000021150 implements MigrationInterface {
	name = 'EnableFulfillmentForActiveTenants1791000021150';

	/**
	 * Up Migration
	 *
	 * @param queryRunner
	 */
	public async up(queryRunner: QueryRunner): Promise<void> {
		console.log(chalk.yellow(this.name + ' start running!'));

		switch (migrationDialect(queryRunner)) {
			case 'sqlite':
				await this.sqliteUpQueryRunner(queryRunner);
				break;
			case 'postgres':
				await this.postgresUpQueryRunner(queryRunner);
				break;
			case 'mysql':
				await this.mysqlUpQueryRunner(queryRunner);
				break;
		}
	}

	/**
	 * Down Migration
	 *
	 * Changes nothing. A toggle switched on here cannot be told apart from one an administrator switched on, and
	 * switching it off again would refuse the fulfilment routes to a tenant that holds fulfilment data.
	 */
	public async down(): Promise<void> {
		console.log(chalk.yellow(this.name + ' reverting changes!'));
	}

	/**
	 * PostgresDB Up Migration: the API and the worker may migrate at once, so the set's lock is taken first.
	 *
	 * @param queryRunner
	 */
	public async postgresUpQueryRunner(queryRunner: QueryRunner): Promise<void> {
		await lockMigrations(queryRunner, 'gauzy-fulfillment:migrations');
		await enableFulfillmentFeature(queryRunner, 'postgres');
	}

	/**
	 * SqliteDB and BetterSQlite3DB Up Migration
	 *
	 * @param queryRunner
	 */
	public async sqliteUpQueryRunner(queryRunner: QueryRunner): Promise<void> {
		await enableFulfillmentFeature(queryRunner, 'sqlite');
	}

	/**
	 * MySQL Up Migration
	 *
	 * @param queryRunner
	 */
	public async mysqlUpQueryRunner(queryRunner: QueryRunner): Promise<void> {
		await enableFulfillmentFeature(queryRunner, 'mysql');
	}
}

async function enableFulfillmentFeature(queryRunner: QueryRunner, dialect: MigrationDialect): Promise<void> {
	const statements = fulfillmentToggleStatements(dialect);
	const features: Array<{ id: string }> = await queryRunner.query(statements.findFeature, [FULFILLMENT_FEATURE_CODE]);

	for (const feature of features) {
		await queryRunner.query(statements.enableStoredToggles, [feature.id]);
		await addTenantToggles(queryRunner, statements, feature.id);
	}
}

/** Writes an enabled tenant-wide toggle for each tenant with fulfilment data that has no live one. */
async function addTenantToggles(
	queryRunner: QueryRunner,
	statements: IFulfillmentToggleStatements,
	featureId: string
): Promise<void> {
	const tenants: Array<{ id: string }> = await queryRunner.query(statements.tenantsWithoutToggle, [featureId]);

	for (const tenant of tenants) {
		await queryRunner.query(statements.insertToggle, [randomUUID(), tenant.id, featureId]);
	}
}

function fulfillmentToggleStatements(dialect: MigrationDialect): IFulfillmentToggleStatements {
	const q = (name: string) => quoteIdentifierFor(dialect, name);
	const parameter = (position: number) => parameterFor(dialect, position);
	const tenantsWithData = FULFILLMENT_TABLES.map((table) => `SELECT ${q('tenantId')} FROM ${q(table)}`).join(
		' UNION '
	);
	const tenantId = `${q('tenant')}.${q('id')}`;
	const liveTenantWideToggle =
		`SELECT 1 FROM ${q('feature_organization')} ${q('toggle')} ` +
		`WHERE ${q('toggle')}.${q('featureId')} = ${parameter(1)} ` +
		`AND ${q('toggle')}.${q('tenantId')} = ${tenantId} ` +
		`AND ${q('toggle')}.${q('organizationId')} IS NULL ` +
		`AND ${q('toggle')}.${q('deletedAt')} IS NULL`;

	return {
		findFeature: `SELECT ${q('id')} FROM ${q('feature')} WHERE ${q('code')} = ${parameter(1)}`,
		enableStoredToggles:
			`UPDATE ${q('feature_organization')} SET ${q('isEnabled')} = TRUE, ${q('updatedAt')} = CURRENT_TIMESTAMP ` +
			`WHERE ${q('featureId')} = ${parameter(1)} AND ${q('isEnabled')} = FALSE AND ${q('deletedAt')} IS NULL ` +
			`AND ${q('tenantId')} IN (${tenantsWithData})`,
		tenantsWithoutToggle:
			`SELECT ${tenantId} FROM ${q('tenant')} ` +
			`WHERE ${tenantId} IN (${tenantsWithData}) AND NOT EXISTS (${liveTenantWideToggle})`,
		insertToggle:
			`INSERT INTO ${q('feature_organization')} (${q('id')}, ${q('tenantId')}, ${q('featureId')}, ${q('isEnabled')}) ` +
			`VALUES (${parameter(1)}, ${parameter(2)}, ${parameter(3)}, TRUE)`
	};
}

function parameterFor(dialect: MigrationDialect, position: number): string {
	if (dialect === 'postgres') {
		return `$${position}`;
	}
	return '?';
}
