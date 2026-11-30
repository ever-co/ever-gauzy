import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { FeatureModule, RolePermissionModule, TenantSettingModule } from '@gauzy/core';
import { ADMIN_JOB_ENTITIES, AdminJobsDataModule } from './jobs/admin-jobs-data.module';
import { AdminJobsController } from './jobs/admin-jobs.controller';
import { AdminJobsService } from './jobs/admin-jobs.service';
import { AdminPluginsController } from './workers/admin-plugins.controller';
import { AdminQueueReader } from './workers/admin-queue-reader.service';
import { ADMIN_WORKER_ENTITIES, AdminWorkersDataModule } from './workers/admin-workers-data.module';
import { AdminWorkersController } from './workers/admin-workers.controller';
import { AdminWorkersService } from './workers/admin-workers.service';
import { BacklogCardsService } from './workers/backlog-cards.service';

/** The tables the console maps, in both ORMs. */
export const ADMIN_CONSOLE_ENTITIES = [...ADMIN_JOB_ENTITIES, ...ADMIN_WORKER_ENTITIES];

/**
 * The console's Nest wiring. Every controller it declares is guarded by `TenantPermissionGuard`, `PermissionGuard`
 * and `FeatureFlagGuard` with `FEATURE_ADMIN_CONSOLE`, so a tenant with the feature off is answered 404.
 *
 * `AdminJobsDataModule` provides the jobs tables and the run ledger reads, `AdminWorkersDataModule` the heartbeats,
 * `DiscoveryModule` the providers the queue reader finds this process's queues among, `FeatureModule` and
 * `RolePermissionModule` the services the feature and permission guards resolve, and `TenantSettingModule` the
 * tenant count the operator guard reads.
 */
@Module({
	imports: [
		AdminJobsDataModule,
		AdminWorkersDataModule,
		DiscoveryModule,
		FeatureModule,
		RolePermissionModule,
		TenantSettingModule
	],
	controllers: [AdminJobsController, AdminWorkersController, AdminPluginsController],
	providers: [AdminJobsService, AdminQueueReader, BacklogCardsService, AdminWorkersService],
	exports: [AdminJobsDataModule]
})
export class AdminConsoleModule {}
