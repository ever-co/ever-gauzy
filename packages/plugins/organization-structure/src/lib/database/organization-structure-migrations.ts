import { MigrationInterface } from 'typeorm';

/** The plugin's migrations, oldest first; the platform orders them with its own by their timestamps. */
export const ORGANIZATION_STRUCTURE_MIGRATIONS: Array<new () => MigrationInterface> = [];
