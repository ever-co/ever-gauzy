import { MigrationInterface } from 'typeorm';

/**
 * The plugin's migrations, oldest first; the platform orders them with its own by their timestamps. The set is
 * listed only where the plugin is loaded, so an installation with `GAUZY_INTEGRATION_HUB_ENABLED` off runs none.
 */
export const INTEGRATION_HUB_MIGRATIONS: Array<new () => MigrationInterface> = [];
