import 'reflect-metadata';
import { GLOBAL_MODULE_METADATA, MODULE_METADATA } from '@nestjs/common/constants';
import {
	getEntitiesFromPlugins,
	getPluginDependencies,
	getSubscribersFromPlugins,
	resolvePluginLoadOrder
} from '@gauzy/plugin';
import { InventoryValuationModule } from './inventory-valuation.module';
import { InventoryValuationPlugin } from './inventory-valuation.plugin';

/** A stand-in for the inventory plugin: the load-order resolver knows it by its class name. */
class InventoryPlugin {}

describe('InventoryValuationPlugin', () => {
	it('names the inventory plugin as its prerequisite, by package, without importing it', () => {
		expect(getPluginDependencies(InventoryValuationPlugin)).toEqual(['@gauzy/plugin-inventory']);
	});

	it('loads after the inventory plugin, and is refused where the inventory plugin is missing', () => {
		expect(resolvePluginLoadOrder([InventoryValuationPlugin, InventoryPlugin])).toEqual([
			InventoryPlugin,
			InventoryValuationPlugin
		]);
		expect(() => resolvePluginLoadOrder([InventoryValuationPlugin])).toThrow(/@gauzy\/plugin-inventory/);
	});

	it('changes no inventory route, job or table: no entity, no subscriber, no provider, nothing global', () => {
		expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, InventoryValuationPlugin)).toEqual([
			InventoryValuationModule
		]);
		expect(getEntitiesFromPlugins([InventoryValuationPlugin])).toEqual([]);
		expect(getSubscribersFromPlugins([InventoryValuationPlugin])).toEqual([]);
		expect(Reflect.getMetadata(GLOBAL_MODULE_METADATA, InventoryValuationModule)).toBeUndefined();
		expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, InventoryValuationModule) ?? []).toEqual([]);
		expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, InventoryValuationModule) ?? []).toEqual([]);
		expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, InventoryValuationModule) ?? []).toEqual([]);
	});
});
