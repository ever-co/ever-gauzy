/**
 * Public API Surface of @gauzy/plugin-admin-console
 */
export * from './lib/admin-console.plugin';
export * from './lib/admin-console.module';
export * from './lib/admin-console.features';
export * from './lib/admin-console.permissions';
export * from './lib/admin-console.settings';
export * from './lib/common/installation-operator.guard';

export * from './lib/database/migrations/1791000029100-CreateAdminJobsAndErrorsTables';
export * from './lib/database/migrations/1791000029170-SeedAdminConsoleFeature';
export * from './lib/database/migrations/1791000029180-SeedAdminJobsRolePermissions';
