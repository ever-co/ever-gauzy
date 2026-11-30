import { DynamicModule, Type } from '@nestjs/common';

/**
 * The class name a loaded plugin is known by: the module of a dynamic module, or the plugin itself.
 *
 * @param plugin A plugin of the process's configuration.
 */
export function pluginClassName(plugin: DynamicModule | Type<unknown>): string {
	if ('module' in plugin) {
		return plugin.module.name;
	}
	return plugin.name;
}
