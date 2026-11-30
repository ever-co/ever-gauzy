import { Module } from '@nestjs/common';
import { FeatureModule, RolePermissionModule, TenantSettingModule } from '@gauzy/core';
import { ADMIN_JOB_ENTITIES, AdminJobsDataModule } from './jobs/admin-jobs-data.module';
import { AdminJobsController } from './jobs/admin-jobs.controller';
import { AdminJobsService } from './jobs/admin-jobs.service';
import { AdminSettingsModule } from './settings-hub/admin-settings.module';

/** The tables the console maps, in both ORMs. */
export const ADMIN_CONSOLE_ENTITIES = ADMIN_JOB_ENTITIES;

/**
 * The console's Nest wiring. Every controller it declares is guarded by `TenantPermissionGuard`, `PermissionGuard`
 * and `FeatureFlagGuard` with `FEATURE_ADMIN_CONSOLE`, so a tenant with the feature off is answered 404.
 *
 * `AdminJobsDataModule` provides the jobs tables and the run ledger reads, `FeatureModule` and `RolePermissionModule`
 * the services the feature and permission guards resolve, and `TenantSettingModule` the tenant count the operator
 * guard reads.
 */
@Module({
	imports: [AdminJobsDataModule, FeatureModule, RolePermissionModule, TenantSettingModule, AdminSettingsModule],
	controllers: [AdminJobsController],
	providers: [AdminJobsService],
	exports: [AdminJobsDataModule]
})
export class AdminConsoleModule {}
