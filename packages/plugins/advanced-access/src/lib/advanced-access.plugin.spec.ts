/**
 * The plugin's contributions, read the way the platform reads them at boot: the kernel's registries, built from a
 * configured plugin list that holds this plugin only.
 */
jest.mock('@gauzy/config', () => ({
	...jest.requireActual('@gauzy/config'),
	getConfig: () => ({ plugins: [jest.requireActual('./advanced-access.plugin').AdvancedAccessPlugin] })
}));

import 'reflect-metadata';
import { GLOBAL_MODULE_METADATA, MODULE_METADATA } from '@nestjs/common/constants';
import { getEntitiesFromPlugins, getSubscribersFromPlugins } from '@gauzy/plugin';
import { AdvancedAccessModule } from './advanced-access.module';
import { AdvancedAccessPlugin } from './advanced-access.plugin';

describe('AdvancedAccessPlugin', () => {
	it('changes nothing for a tenant on its own: no table, subscriber, provider, route or global module', () => {
		expect(getEntitiesFromPlugins([AdvancedAccessPlugin])).toEqual([]);
		expect(getSubscribersFromPlugins([AdvancedAccessPlugin])).toEqual([]);
		expect(Reflect.getMetadata(GLOBAL_MODULE_METADATA, AdvancedAccessModule)).toBeUndefined();
		expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AdvancedAccessModule) ?? []).toEqual([]);
		expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, AdvancedAccessModule) ?? []).toEqual([]);
		expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AdvancedAccessModule) ?? []).toEqual([]);
	});
});
