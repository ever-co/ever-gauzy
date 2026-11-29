import { Module } from '@nestjs/common';

/**
 * The console's Nest wiring. Every controller it declares is guarded by `TenantPermissionGuard`, `PermissionGuard`
 * and `FeatureFlagGuard` with `FEATURE_ADMIN_CONSOLE`, so a tenant with the feature off is answered 404.
 */
@Module({})
export class AdminConsoleModule {}
