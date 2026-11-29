import { randomUUID } from 'node:crypto';
import { MigrationInterface, QueryRunner } from 'typeorm';
import { MigrationDialect, quoteIdentifierFor } from '@gauzy/core';
import { startBusinessDocumentsMigration } from '../business-documents-migration-start';

/** The catalogue row of `FEATURE_BUSINESS_DOCUMENTS`, as the fresh-install seed writes it. */
export const BUSINESS_DOCUMENTS_FEATURE_ROW = {
	name: 'Business documents',
	code: 'FEATURE_BUSINESS_DOCUMENTS',
	description: 'Numbering series, document flow, change sets, recurrence and bulk runs for business documents.',
	image: null,
	link: 'pages/settings/numbering',
	status: 'info',
	icon: 'file-text-outline'
} as const;

const FEATURE_COLUMNS = ['id', 'name', 'code', 'description', 'image', 'link', 'status', 'icon'];

/** The positional parameter `position` (from 1) as the dialect writes it. */
function placeholder(dialect: MigrationDialect, position: number): string {
	if (dialect === 'postgres') {
		return `$${position}`;
	}
	return '?';
}

/**
 * Gives an existing installation the `FEATURE_BUSINESS_DOCUMENTS` catalogue row.
 *
 * An installation that exists already ran the core feature seed before this code was in the catalogue, so it has
 * no row, and without one Settings > Features shows nothing to switch on. A catalogue row and no toggle row is
 * "off by default": a tenant that wants business documents switches them on. A fresh installation gets the same
 * row from the core seed first, and this migration then finds it and writes nothing.
 */
export class SeedBusinessDocumentsFeature1791000070190 implements MigrationInterface {
	name = 'SeedBusinessDocumentsFeature1791000070190';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const dialect = await startBusinessDocumentsMigration(queryRunner);
		if (await this.hasRow(queryRunner, dialect)) {
			return;
		}
		const row = BUSINESS_DOCUMENTS_FEATURE_ROW;
		const columns = FEATURE_COLUMNS.map((column) => quoteIdentifierFor(dialect, column)).join(', ');
		const values = FEATURE_COLUMNS.map((_column, index) => placeholder(dialect, index + 1)).join(', ');
		const table = quoteIdentifierFor(dialect, 'feature');
		const parameters = [
			randomUUID(),
			row.name,
			row.code,
			row.description,
			row.image,
			row.link,
			row.status,
			row.icon
		];
		try {
			await queryRunner.query(`INSERT INTO ${table} (${columns}) VALUES (${values})`, parameters);
		} catch (error) {
			// The API and the worker start together. PostgreSQL makes the second wait on the set's lock; elsewhere
			// the other process may have written the row since the probe.
			if (await this.hasRow(queryRunner, dialect)) {
				return;
			}
			throw error;
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const dialect = await startBusinessDocumentsMigration(queryRunner);
		const feature = quoteIdentifierFor(dialect, 'feature');
		const toggles = quoteIdentifierFor(dialect, 'feature_organization');
		const id = quoteIdentifierFor(dialect, 'id');
		const code = quoteIdentifierFor(dialect, 'code');
		const featureId = quoteIdentifierFor(dialect, 'featureId');
		const byCode = `${code} = ${placeholder(dialect, 1)}`;
		await queryRunner.query(
			`DELETE FROM ${toggles} WHERE ${featureId} IN (SELECT ${id} FROM ${feature} WHERE ${byCode})`,
			[BUSINESS_DOCUMENTS_FEATURE_ROW.code]
		);
		await queryRunner.query(`DELETE FROM ${feature} WHERE ${byCode}`, [BUSINESS_DOCUMENTS_FEATURE_ROW.code]);
	}

	private async hasRow(queryRunner: QueryRunner, dialect: MigrationDialect): Promise<boolean> {
		const id = quoteIdentifierFor(dialect, 'id');
		const feature = quoteIdentifierFor(dialect, 'feature');
		const code = quoteIdentifierFor(dialect, 'code');
		const rows: unknown[] = await queryRunner.query(
			`SELECT ${id} FROM ${feature} WHERE ${code} = ${placeholder(dialect, 1)}`,
			[BUSINESS_DOCUMENTS_FEATURE_ROW.code]
		);
		return rows.length > 0;
	}
}
