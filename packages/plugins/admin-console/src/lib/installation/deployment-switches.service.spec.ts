jest.mock('@gauzy/config', () => ({ environment: {}, getConfig: () => ({ plugins: [] }) }));
jest.mock('@gauzy/core', () => ({
	SettingSource: jest.requireActual('@gauzy/core/src/lib/tenant/tenant-setting/setting-resolution').SettingSource,
	FeatureService: class FeatureService {}
}));

import { DynamicModule, Type } from '@nestjs/common';
import { GauzyCorePlugin } from '@gauzy/plugin';
import { FeatureService } from '@gauzy/core';
import { DEPLOYMENT_SWITCHES, DeploymentSwitchSetting } from './deployment-switches';
import { DeploymentSwitchesService } from './deployment-switches.service';
import { IInstallationProcess } from './installation-process';
import { IDeploymentSwitchView } from './installation.types';

class ChatPlugin {}
class EverStatsPlugin {}
class InboxPlugin {}
class InboxDeliveryPlugin {}
class DocsLivePlugin {}

@GauzyCorePlugin({
	features: [
		{ code: 'FEATURE_INTEGRATION_HUB', name: 'Integration hub' },
		{ code: 'FEATURE_INTEGRATION_HUB_TARGETS', name: 'Integration hub targets' }
	]
})
class IntegrationHubPlugin {}

function serviceOver(
	env: Record<string, string | undefined>,
	plugins: Array<DynamicModule | Type<unknown>>,
	catalogue: string[] = []
) {
	const features = {
		find: jest.fn(async () => catalogue.map((code) => ({ code })))
	};
	const installation: IInstallationProcess = { env, environment: {} as never, plugins: () => plugins };
	const service = new DeploymentSwitchesService(features as unknown as FeatureService, installation);
	return { service, features };
}

function switchOf(views: IDeploymentSwitchView[], variable: string): IDeploymentSwitchView {
	return views.find((view) => view.environmentVariable === variable);
}

describe('DeploymentSwitchesService', () => {
	it('lists every switch the API reads at boot, in its order', async () => {
		const { service } = serviceOver({}, []);

		const views = await service.list();

		expect(views.map((view) => view.environmentVariable)).toEqual(
			DEPLOYMENT_SWITCHES.map((entry) => entry.environmentVariable)
		);
	});

	it('says how each variable is set and where the answer comes from', async () => {
		const { service } = serviceOver(
			{ GAUZY_CHAT_ENABLED: 'true', GAUZY_REALTIME_ENABLED: 'false', GAUZY_INBOX_ENABLED: 'yes' },
			[ChatPlugin]
		);

		const views = await service.list();

		expect(switchOf(views, 'GAUZY_CHAT_ENABLED')).toMatchObject({
			setting: DeploymentSwitchSetting.ON,
			source: 'ENVIRONMENT',
			enabled: true
		});
		expect(switchOf(views, 'GAUZY_REALTIME_ENABLED')).toMatchObject({
			setting: DeploymentSwitchSetting.OFF,
			source: 'ENVIRONMENT',
			enabled: false
		});
		expect(switchOf(views, 'GAUZY_INBOX_ENABLED')).toMatchObject({
			setting: DeploymentSwitchSetting.UNRECOGNIZED,
			source: 'DEFAULT',
			enabled: false
		});
		expect(switchOf(views, 'GAUZY_TASK_AUTOMATIONS_ENABLED')).toMatchObject({
			setting: DeploymentSwitchSetting.UNSET,
			source: 'DEFAULT',
			enabled: false
		});
	});

	it('never repeats the value of a variable it does not understand', async () => {
		const { service } = serviceOver({ GAUZY_CHAT_ENABLED: 'planted-switch-value-7f3a' }, []);

		const views = await service.list();

		expect(JSON.stringify(views)).not.toContain('planted-switch-value-7f3a');
	});

	it('reports a switch on only where this process loaded its plugins', async () => {
		const { service } = serviceOver({ GAUZY_CHAT_ENABLED: 'true' }, []);

		const views = await service.list();

		expect(switchOf(views, 'GAUZY_CHAT_ENABLED')).toMatchObject({
			setting: DeploymentSwitchSetting.ON,
			enabled: false
		});
	});

	it('reports a switch that is on by default as on while it is unset', async () => {
		const { service } = serviceOver({}, [EverStatsPlugin]);

		const views = await service.list();

		expect(switchOf(views, 'EVER_STATS_ENABLED')).toMatchObject({
			defaultEnabled: true,
			setting: DeploymentSwitchSetting.UNSET,
			enabled: true
		});
	});

	it('tells apart two switches that load the same plugin', async () => {
		const { service } = serviceOver(
			{ GAUZY_INBOX_ENABLED: 'true', GAUZY_INBOX_NOTIFICATION_EMAIL_ENABLED: 'true' },
			[InboxPlugin, InboxDeliveryPlugin]
		);

		const views = await service.list();

		expect(switchOf(views, 'GAUZY_INBOX_NOTIFICATION_EMAIL_ENABLED').enabled).toBe(true);
		expect(switchOf(views, 'GAUZY_INBOX_WEB_PUSH_ENABLED').enabled).toBe(false);
	});

	it('reads each switch by the rule its plugin reads it with: blanks around the value count for live docs only', async () => {
		const { service } = serviceOver({ GAUZY_DOCS_LIVE_ENABLED: ' true ', GAUZY_CHAT_ENABLED: ' true ' }, [
			DocsLivePlugin
		]);

		const views = await service.list();

		expect(switchOf(views, 'GAUZY_DOCS_LIVE_ENABLED')).toMatchObject({
			setting: DeploymentSwitchSetting.ON,
			source: 'ENVIRONMENT',
			enabled: true
		});
		expect(switchOf(views, 'GAUZY_CHAT_ENABLED')).toMatchObject({
			setting: DeploymentSwitchSetting.UNRECOGNIZED,
			source: 'DEFAULT',
			enabled: false
		});
	});

	describe('a switch whose plugins no other switch loads', () => {
		const sharedPlugins = new Set(
			DEPLOYMENT_SWITCHES.flatMap((entry) => entry.plugins).filter(
				(name, index, all) => all.indexOf(name) !== index
			)
		);
		const ownSwitches = DEPLOYMENT_SWITCHES.filter((entry) =>
			entry.plugins.every((name) => !sharedPlugins.has(name))
		);
		const values = [undefined, '', 'true', 'false', ' true ', ' false ', 'TRUE', 'yes'];
		const cases = ownSwitches.flatMap((entry) =>
			values.flatMap((value) => [true, false].map((loaded) => ({ entry, value, loaded })))
		);

		/** A plugin class under the name the API loads it by. */
		function pluginNamed(name: string): Type<unknown> {
			return { [name]: class {} }[name];
		}

		it.each(cases)(
			'never reads $entry.environmentVariable=$value differently from whether its plugin loaded ($loaded)',
			async ({ entry, value, loaded }) => {
				const plugins = loaded ? entry.plugins.map(pluginNamed) : [];
				const { service } = serviceOver({ [entry.environmentVariable]: value }, plugins);

				const views = await service.list();

				expect(switchOf(views, entry.environmentVariable).enabled).toBe(loaded);
			}
		);
	});

	it('says whether the catalogue holds the rows of the features each switch brings', async () => {
		const { service, features } = serviceOver(
			{ GAUZY_INTEGRATION_HUB_ENABLED: 'true' },
			[IntegrationHubPlugin],
			['FEATURE_INTEGRATION_HUB', 'FEATURE_CHAT']
		);

		const views = await service.list();

		expect(switchOf(views, 'GAUZY_CHAT_ENABLED').features).toEqual([{ code: 'FEATURE_CHAT', inCatalogue: true }]);
		expect(switchOf(views, 'GAUZY_INTEGRATION_HUB_ENABLED').features).toEqual([
			{ code: 'FEATURE_INTEGRATION_HUB', inCatalogue: true },
			{ code: 'FEATURE_INTEGRATION_HUB_TARGETS', inCatalogue: false }
		]);
		expect(switchOf(views, 'GAUZY_ADVANCED_ACCESS_ENABLED').features).toEqual([
			{ code: 'FEATURE_ADVANCED_ACCESS', inCatalogue: false },
			{ code: 'FEATURE_ACCESS_RECORD_RULES', inCatalogue: false },
			{ code: 'FEATURE_ACCESS_DIRECTORY', inCatalogue: false },
			{ code: 'FEATURE_ACCESS_PRIVACY', inCatalogue: false }
		]);
		expect(features.find).toHaveBeenCalledTimes(1);
	});
});
