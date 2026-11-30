import { Module } from '@nestjs/common';
import { FeatureModule, JobExecutionModule, RolePermissionModule, TenantSettingModule } from '@gauzy/core';
import { AdminDeadLetterStoreService } from './dead-letters/admin-dead-letter-store.service';
import { AdminDeadLettersController } from './dead-letters/admin-dead-letters.controller';
import { AdminDeadLettersService } from './dead-letters/admin-dead-letters.service';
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
 * `AdminJobsDataModule` provides the jobs tables and the run ledger reads, `JobExecutionModule` the dead-letter
 * store's repositories, `FeatureModule` and `RolePermissionModule` the services the feature and permission guards
 * resolve, `TenantSettingModule` the tenant count the operator guard reads, and `AdminSettingsModule` the settings
 * hub, deployment switches and installation settings routes.
 */
@Module({
	imports: [
		AdminJobsDataModule,
		JobExecutionModule,
		FeatureModule,
		RolePermissionModule,
		TenantSettingModule,
		AdminSettingsModule
	],
	controllers: [AdminJobsController, AdminDeadLettersController],
	providers: [AdminJobsService, AdminDeadLetterStoreService, AdminDeadLettersService],
	exports: [AdminJobsDataModule]
})
export class AdminConsoleModule {}
