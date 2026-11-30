import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { FeatureModule, JobExecutionModule, RolePermissionModule, TenantSettingModule } from '@gauzy/core';
import { AdminJobControl } from './jobs/admin-job-control.entity';
import { AdminJobControlService } from './jobs/admin-job-control.service';
import { AdminJobLedgerService } from './jobs/admin-job-ledger.service';
import { AdminJobRunRequest } from './jobs/admin-job-run-request.entity';
import { AdminJobRunRequestService } from './jobs/admin-job-run-request.service';
import { AdminJobSummary } from './jobs/admin-job-summary.entity';
import { AdminJobSummaryService } from './jobs/admin-job-summary.service';
import { AdminJobsController } from './jobs/admin-jobs.controller';
import { AdminJobsService } from './jobs/admin-jobs.service';
import { MikroOrmAdminJobControlRepository } from './jobs/repository/mikro-orm-admin-job-control.repository';
import { MikroOrmAdminJobRunRequestRepository } from './jobs/repository/mikro-orm-admin-job-run-request.repository';
import { MikroOrmAdminJobSummaryRepository } from './jobs/repository/mikro-orm-admin-job-summary.repository';
import { TypeOrmAdminJobControlRepository } from './jobs/repository/type-orm-admin-job-control.repository';
import { TypeOrmAdminJobRunRequestRepository } from './jobs/repository/type-orm-admin-job-run-request.repository';
import { TypeOrmAdminJobSummaryRepository } from './jobs/repository/type-orm-admin-job-summary.repository';

/** The tables the console maps, in both ORMs. */
export const ADMIN_CONSOLE_ENTITIES = [AdminJobSummary, AdminJobControl, AdminJobRunRequest];

/**
 * The console's Nest wiring. Every controller it declares is guarded by `TenantPermissionGuard`, `PermissionGuard`
 * and `FeatureFlagGuard` with `FEATURE_ADMIN_CONSOLE`, so a tenant with the feature off is answered 404.
 *
 * `JobExecutionModule` provides the run ledger's repositories, `FeatureModule` and `RolePermissionModule` the
 * services the feature and permission guards resolve, and `TenantSettingModule` the tenant count the operator
 * guard reads.
 */
@Module({
	imports: [
		TypeOrmModule.forFeature(ADMIN_CONSOLE_ENTITIES),
		MikroOrmModule.forFeature(ADMIN_CONSOLE_ENTITIES),
		JobExecutionModule,
		FeatureModule,
		RolePermissionModule,
		TenantSettingModule
	],
	controllers: [AdminJobsController],
	providers: [
		TypeOrmAdminJobSummaryRepository,
		MikroOrmAdminJobSummaryRepository,
		TypeOrmAdminJobControlRepository,
		MikroOrmAdminJobControlRepository,
		TypeOrmAdminJobRunRequestRepository,
		MikroOrmAdminJobRunRequestRepository,
		AdminJobLedgerService,
		AdminJobSummaryService,
		AdminJobControlService,
		AdminJobRunRequestService,
		AdminJobsService
	],
	exports: [AdminJobLedgerService, AdminJobSummaryService, AdminJobControlService, AdminJobRunRequestService]
})
export class AdminConsoleModule {}
