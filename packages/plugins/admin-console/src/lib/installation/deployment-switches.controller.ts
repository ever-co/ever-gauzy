import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionsEnum } from '@gauzy/contracts';
import { FeatureFlag } from '@gauzy/common';
import { FeatureFlagGuard, PermissionGuard, Permissions, TenantPermissionGuard } from '@gauzy/core';
import { AdminConsoleFeatures } from '../admin-console.features';
import { DeploymentSwitchesService } from './deployment-switches.service';
import { IDeploymentSwitchView } from './installation.types';

/**
 * The deployment switches of this process, for their section of the existing features page next to the tenant and
 * organization features, read by whoever manages the tenant's settings.
 *
 * Read-only: a switch is set in the environment and read at boot, and no route changes it. The console feature gates
 * the route (404 while it is off for the caller's tenant).
 */
@ApiTags('Administration console')
@ApiBearerAuth()
@UseGuards(TenantPermissionGuard, PermissionGuard, FeatureFlagGuard)
@FeatureFlag(AdminConsoleFeatures.ADMIN_CONSOLE)
@Permissions(PermissionsEnum.TENANT_SETTING)
@Controller('/admin/deployment-switches')
export class DeploymentSwitchesController {
	constructor(private readonly switches: DeploymentSwitchesService) {}

	@ApiOperation({
		summary:
			'Each deployment switch: its variable, how it is set (never its value), whether this process loaded its plugins and whether the catalogue holds their features.'
	})
	@Header('Cache-Control', 'no-store')
	@Get()
	list(): Promise<IDeploymentSwitchView[]> {
		return this.switches.list();
	}
}
