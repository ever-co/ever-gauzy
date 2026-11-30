/**
 * The guards and permissions of the settings hub, deployment switches and installation settings routes, read from
 * the decorators Nest applies, and what each route hands its service.
 *
 * `@gauzy/core` is the pieces the routes and their services use, and stand-ins for the guards: its barrel boots the
 * whole application graph.
 */
jest.mock('@gauzy/config', () => ({ environment: {}, getConfig: () => ({ plugins: [] }) }));
jest.mock('@gauzy/scheduler', () => ({ isSchedulerQueueRootEnabled: () => false }));
jest.mock('@gauzy/core', () => ({
	...jest.requireActual('@gauzy/core/src/lib/core/errors/api-error-codes'),
	...jest.requireActual('@gauzy/core/src/lib/core/errors/api-exception'),
	...jest.requireActual('@gauzy/core/src/lib/bootstrap/body-parsers'),
	...jest.requireActual('@gauzy/core/src/lib/tenant/tenant-setting/global-setting-writer'),
	SettingSource: jest.requireActual('@gauzy/core/src/lib/tenant/tenant-setting/setting-resolution').SettingSource,
	Permissions: jest.requireActual('@gauzy/core/src/lib/shared/decorators/permissions.decorator').Permissions,
	UseValidationPipe: jest.requireActual('@gauzy/core/src/lib/shared/pipes/use-validation.pipe').UseValidationPipe,
	RequestContext: { currentUserId: jest.fn(), hasRole: jest.fn(), hasAnyPermission: jest.fn() },
	TenantPermissionGuard: class TenantPermissionGuard {},
	PermissionGuard: class PermissionGuard {},
	FeatureFlagGuard: class FeatureFlagGuard {},
	FeatureService: class FeatureService {},
	TenantSettingService: class TenantSettingService {}
}));

import { Type } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { FEATURE_METADATA, PERMISSIONS_METADATA } from '@gauzy/constants';
import { featureFlagsOf } from '@gauzy/common';
import { PermissionsEnum } from '@gauzy/contracts';
import { FeatureFlagGuard, PermissionGuard, TenantPermissionGuard } from '@gauzy/core';
import { AdminConsoleFeatures } from '../admin-console.features';
import { InstallationOperatorGuard } from '../common/installation-operator.guard';
import { DeploymentSwitchesController } from '../installation/deployment-switches.controller';
import { DeploymentSwitchesService } from '../installation/deployment-switches.service';
import { InstallationSettingsController } from '../installation/installation-settings.controller';
import { InstallationSettingsService } from '../installation/installation-settings.service';
import { SettingsHubController } from './settings-hub.controller';
import { SettingsHubService } from './settings-hub.service';

const CONTROLLERS: Array<Type<unknown>> = [
	SettingsHubController,
	DeploymentSwitchesController,
	InstallationSettingsController
];

function handlersOf(controller: Type<unknown>): string[] {
	const prototype = controller.prototype;
	return Object.getOwnPropertyNames(prototype).filter((name) => name !== 'constructor');
}

describe('console settings routes', () => {
	it.each(CONTROLLERS)(
		'gates every route of %p with the console feature, the guards on the class only',
		(controller) => {
			expect(featureFlagsOf(Reflect.getMetadata(FEATURE_METADATA, controller))).toEqual([
				AdminConsoleFeatures.ADMIN_CONSOLE
			]);
			for (const name of handlersOf(controller)) {
				expect({ name, guards: Reflect.getMetadata(GUARDS_METADATA, controller.prototype[name]) }).toEqual({
					name,
					guards: undefined
				});
			}
		}
	);

	it('opens the settings hub to every user of the tenant, each page filtered by its own rules', () => {
		expect(Reflect.getMetadata(GUARDS_METADATA, SettingsHubController)).toEqual([
			TenantPermissionGuard,
			PermissionGuard,
			FeatureFlagGuard
		]);
		expect(Reflect.getMetadata(PERMISSIONS_METADATA, SettingsHubController)).toBeUndefined();
		expect(Reflect.getMetadata(PERMISSIONS_METADATA, SettingsHubController.prototype.find)).toBeUndefined();
	});

	it('opens the deployment switches to whoever manages the tenant settings', () => {
		expect(Reflect.getMetadata(GUARDS_METADATA, DeploymentSwitchesController)).toEqual([
			TenantPermissionGuard,
			PermissionGuard,
			FeatureFlagGuard
		]);
		expect(Reflect.getMetadata(PERMISSIONS_METADATA, DeploymentSwitchesController)).toEqual([
			PermissionsEnum.TENANT_SETTING
		]);
	});

	it('keeps the installation settings for the operator holding GLOBAL_SETTING, the operator guard last', () => {
		expect(Reflect.getMetadata(GUARDS_METADATA, InstallationSettingsController)).toEqual([
			TenantPermissionGuard,
			PermissionGuard,
			FeatureFlagGuard,
			InstallationOperatorGuard
		]);
		expect(Reflect.getMetadata(PERMISSIONS_METADATA, InstallationSettingsController)).toEqual([
			PermissionsEnum.GLOBAL_SETTING
		]);
		expect(
			Reflect.getMetadata(PERMISSIONS_METADATA, InstallationSettingsController.prototype.update)
		).toBeUndefined();
	});

	it('hands each route to its service', async () => {
		const hub = { find: jest.fn(async () => ({ areas: [] })) };
		const switches = { list: jest.fn(async () => []) };
		const settings = { list: jest.fn(async () => []), update: jest.fn(async () => []) };

		await new SettingsHubController(hub as unknown as SettingsHubService).find({ q: 'smtp' });
		await new DeploymentSwitchesController(switches as unknown as DeploymentSwitchesService).list();
		const installation = new InstallationSettingsController(settings as unknown as InstallationSettingsService);
		await installation.list();
		await installation.update({ values: { posthogEnabled: false } });

		expect(hub.find).toHaveBeenCalledWith('smtp');
		expect(switches.list).toHaveBeenCalledTimes(1);
		expect(settings.list).toHaveBeenCalledTimes(1);
		expect(settings.update).toHaveBeenCalledWith({ posthogEnabled: false });
	});
});
