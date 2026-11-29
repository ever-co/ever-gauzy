import { FeatureEnum } from '@gauzy/contracts';
import { PluginFeatureContribution } from '@gauzy/plugin';

const ADMIN_CONSOLE_FEATURE_CODE = 'FEATURE_ADMIN_CONSOLE';

/**
 * The feature code, as the platform feature enum.
 *
 * The catalogue is a closed enumeration this package must not edit: a contributed code is unioned into it at
 * bootstrap, so the value is an ordinary string by the time a guard reads it.
 *
 * @param code The feature code.
 * @returns The code, as the platform feature enum.
 */
function feature(code: string): FeatureEnum {
	return code as unknown as FeatureEnum;
}

/** The feature code every console route is gated with through `@FeatureFlag`. */
export const AdminConsoleFeatures = {
	ADMIN_CONSOLE: feature(ADMIN_CONSOLE_FEATURE_CODE)
} as const;

/**
 * The feature this plugin contributes. Off by default: with it off a tenant reaches no console route, sees no
 * console menu entry, and the console's jobs leave its data alone.
 */
export const ADMIN_CONSOLE_FEATURE_CONTRIBUTIONS: PluginFeatureContribution[] = [
	{
		code: ADMIN_CONSOLE_FEATURE_CODE,
		name: 'Administration console',
		description:
			'Setup wizard, onboarding checklists and tours, navigation, translations, backups and usage choices for the tenant, and the jobs, errors and health pages for the installation operator.',
		icon: 'settings-2-outline',
		defaultEnabled: false
	}
];
