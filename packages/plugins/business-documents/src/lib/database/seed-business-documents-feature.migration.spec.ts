/**
 * `SeedBusinessDocumentsFeature1791000070190` on a real SQLite file database: an existing installation gets the
 * catalogue row the fresh-install seed writes and no toggle row, a second run writes nothing, a row already there
 * is left as it is, and `down` removes the row with its toggles.
 */
// The core barrel boots the whole application graph; the migration calls only the migration helpers.
jest.mock('@gauzy/core', () => jest.requireActual('@gauzy/core/src/lib/database/migration-helpers'));

import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource, QueryRunner } from 'typeorm';
import { COMMERCE_CATALOGUE } from '@gauzy/core/src/lib/feature/commerce-feature-catalogue';
import { BUSINESS_DOCUMENTS_FEATURES } from '../business-documents.features';
import { BUSINESS_DOCUMENTS_MIGRATION_LOCK } from './business-documents-migration-start';
import { BUSINESS_DOCUMENTS_MIGRATIONS } from './business-documents-migrations';
import { CREATE_FEATURE_ORGANIZATION_TABLE, CREATE_FEATURE_TABLE } from './testing/platform-feature-tables';
import {
	BUSINESS_DOCUMENTS_FEATURE_ROW,
	SeedBusinessDocumentsFeature1791000070190
} from './migrations/1791000070190-SeedBusinessDocumentsFeature';

jest.setTimeout(60_000);

const CODE = 'FEATURE_BUSINESS_DOCUMENTS';

type FeatureRow = {
	id: string;
	name: string;
	code: string;
	description: string;
	image: string | null;
	link: string;
	status: string;
	icon: string;
};

/** A runner for a dialect this machine has no server for: it records each statement and finds no row. */
function recordingRunner(type: string): { queryRunner: QueryRunner; statements: unknown[][] } {
	const statements: unknown[][] = [];
	const queryRunner = {
		connection: { options: { type } },
		query: async (sql: string, parameters?: unknown[]) => {
			statements.push([sql, parameters]);
			return [];
		}
	} as unknown as QueryRunner;
	return { queryRunner, statements };
}

describe('SeedBusinessDocumentsFeature1791000070190', () => {
	let dir: string;
	let dataSource: DataSource;

	const featureRows = async (): Promise<FeatureRow[]> =>
		dataSource.query(
			`SELECT "id", "name", "code", "description", "image", "link", "status", "icon" FROM "feature" WHERE "code" = ?`,
			[CODE]
		);
	const toggleCount = async (): Promise<number> => {
		const rows: unknown[] = await dataSource.query(`SELECT "id" FROM "feature_organization"`);
		return rows.length;
	};
	const run = async (step: 'up' | 'down') => {
		const queryRunner = dataSource.createQueryRunner();
		try {
			await new SeedBusinessDocumentsFeature1791000070190()[step](queryRunner);
		} finally {
			await queryRunner.release();
		}
	};

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'seed-business-documents-feature-'));
	});

	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	beforeEach(async () => {
		dataSource = new DataSource({
			type: 'better-sqlite3',
			database: join(dir, `${randomUUID()}.sqlite3`),
			logging: false
		});
		await dataSource.initialize();
		await dataSource.query(CREATE_FEATURE_TABLE);
		await dataSource.query(CREATE_FEATURE_ORGANIZATION_TABLE);
	});

	afterEach(async () => {
		await dataSource.destroy();
	});

	it('writes the row the fresh-install seed writes, and the one the plugin contributes', () => {
		const catalogued = COMMERCE_CATALOGUE.find((entry) => entry.code === CODE);
		const contributed = BUSINESS_DOCUMENTS_FEATURES.find((entry) => entry.code === CODE);

		expect(catalogued).toEqual({ ...BUSINESS_DOCUMENTS_FEATURE_ROW, defaultEnabled: false });
		expect(contributed).toEqual(
			expect.objectContaining({
				name: BUSINESS_DOCUMENTS_FEATURE_ROW.name,
				description: BUSINESS_DOCUMENTS_FEATURE_ROW.description,
				icon: BUSINESS_DOCUMENTS_FEATURE_ROW.icon,
				link: BUSINESS_DOCUMENTS_FEATURE_ROW.link,
				defaultEnabled: false
			})
		);
	});

	it('is in the plugin set, inside the plugin range', () => {
		expect(BUSINESS_DOCUMENTS_MIGRATIONS).toContain(SeedBusinessDocumentsFeature1791000070190);
		expect(new SeedBusinessDocumentsFeature1791000070190().name).toBe(
			SeedBusinessDocumentsFeature1791000070190.name
		);
		const timestamp = Number(/(\d{13})$/.exec(SeedBusinessDocumentsFeature1791000070190.name)?.[1]);
		expect(timestamp).toBeGreaterThanOrEqual(1791000070100);
		expect(timestamp).toBeLessThanOrEqual(1791000070199);
	});

	it('gives an installation without the row the catalogue row and no toggle, so the flag stays off', async () => {
		await run('up');

		const rows = await featureRows();
		expect(rows).toHaveLength(1);
		const { id, ...row } = rows[0];
		expect(id).toMatch(/^[0-9a-f-]{36}$/);
		expect(row).toEqual(BUSINESS_DOCUMENTS_FEATURE_ROW);
		expect(await toggleCount()).toBe(0);
	});

	it('writes nothing the second time', async () => {
		await run('up');
		const first = await featureRows();

		await run('up');

		expect(await featureRows()).toEqual(first);
	});

	it('leaves the row a fresh installation already has as it is', async () => {
		const id = randomUUID();
		await dataSource.query(
			`INSERT INTO "feature" ("id", "name", "code", "description", "image", "link", "status", "icon") VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				id,
				'Business documents',
				CODE,
				'Kept as it was',
				null,
				'pages/settings/numbering',
				'info',
				'file-text-outline'
			]
		);

		await run('up');

		const rows = await featureRows();
		expect(rows.map((row) => [row.id, row.description])).toEqual([[id, 'Kept as it was']]);
	});

	it('removes the row and its toggles on down', async () => {
		await run('up');
		const [{ id }] = await featureRows();
		await dataSource.query(
			`INSERT INTO "feature_organization" ("id", "tenantId", "featureId", "isEnabled") VALUES (?, ?, ?, 1)`,
			[randomUUID(), randomUUID(), id]
		);

		await run('down');

		expect(await featureRows()).toEqual([]);
		expect(await toggleCount()).toBe(0);
	});

	it('takes the lock of the set first on PostgreSQL, and writes each dialect its own statement', async () => {
		const postgres = recordingRunner('postgres');
		const mysql = recordingRunner('mysql');

		await new SeedBusinessDocumentsFeature1791000070190().up(postgres.queryRunner);
		await new SeedBusinessDocumentsFeature1791000070190().up(mysql.queryRunner);

		expect(postgres.statements[0]).toEqual([
			'SELECT pg_advisory_xact_lock(hashtext($1))',
			[BUSINESS_DOCUMENTS_MIGRATION_LOCK]
		]);
		expect(postgres.statements[1]).toEqual(['SELECT "id" FROM "feature" WHERE "code" = $1', [CODE]]);
		expect(postgres.statements[2][0]).toBe(
			'INSERT INTO "feature" ("id", "name", "code", "description", "image", "link", "status", "icon") VALUES ($1, $2, $3, $4, $5, $6, $7, $8)'
		);
		expect(mysql.statements[0]).toEqual(['SELECT `id` FROM `feature` WHERE `code` = ?', [CODE]]);
		expect(mysql.statements[1][0]).toBe(
			'INSERT INTO `feature` (`id`, `name`, `code`, `description`, `image`, `link`, `status`, `icon`) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
		);
	});
});
