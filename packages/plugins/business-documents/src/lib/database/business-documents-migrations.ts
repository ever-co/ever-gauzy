import { MigrationInterface } from 'typeorm';

/**
 * The plugin's migrations, oldest first (ordered with the platform's by their timestamps). A migration opens
 * through `business-documents-migration-start.ts`, never through this file, so a migration never imports the set
 * that lists it.
 */
export const BUSINESS_DOCUMENTS_MIGRATIONS: Array<new () => MigrationInterface> = [];
