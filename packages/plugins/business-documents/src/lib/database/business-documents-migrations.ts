import { MigrationInterface } from 'typeorm';
import { CreateBusinessDocumentIndexTables1791000070100 } from './migrations/1791000070100-CreateBusinessDocumentIndexTables';
import { SeedBusinessDocumentsFeature1791000070190 } from './migrations/1791000070190-SeedBusinessDocumentsFeature';

/**
 * The plugin's migrations, oldest first (ordered with the platform's by their timestamps). A migration opens
 * through `business-documents-migration-start.ts`, never through this file, so a migration never imports the set
 * that lists it.
 */
export const BUSINESS_DOCUMENTS_MIGRATIONS: Array<new () => MigrationInterface> = [
	CreateBusinessDocumentIndexTables1791000070100,
	SeedBusinessDocumentsFeature1791000070190
];
