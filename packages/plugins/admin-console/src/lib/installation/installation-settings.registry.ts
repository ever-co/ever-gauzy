import { DEFAULT_POSTHOG_HOST } from '@gauzy/common';
import { FileStorageProviderEnum } from '@gauzy/contracts';
import { GRAPHQL_MAX_BODY_BYTES_ENV, resolveGraphqlBodyLimit } from '@gauzy/core';
import { isSchedulerQueueRootEnabled } from '@gauzy/scheduler';
import { IInstallationProcess } from './installation-process';
import { InstallationValueKind } from './installation-value-mask';
import { InstallationSettingArea } from './installation.types';

/** One value of the installation's configuration that the installation settings page lists. */
export interface IInstallationSettingDefinition {
	/** The environment variable, or the global setting for a value the platform reads from one. */
	readonly key: string;
	readonly area: InstallationSettingArea;
	readonly kind: InstallationValueKind;
	readonly environmentVariable?: string;
	/**
	 * The installation's global setting (`tenant_setting` row without a tenant) the platform reads above the
	 * environment for every tenant without a value of its own. Only such a value is changed from the console.
	 */
	readonly globalSetting?: string;
	/** The names a value of kind `CHOICE` may take. */
	readonly choices?: readonly string[];
	/** The value the process uses while no global setting gives one, as its reader computes it. */
	effective(installation: IInstallationProcess): unknown;
}

function fromEnvironment(
	area: InstallationSettingArea,
	kind: InstallationValueKind,
	environmentVariable: string,
	effective: (installation: IInstallationProcess) => unknown
): IInstallationSettingDefinition {
	return { key: environmentVariable, area, kind, environmentVariable, effective };
}

function fromGlobalSetting(
	kind: InstallationValueKind,
	globalSetting: string,
	environmentVariable: string | undefined,
	effective: (installation: IInstallationProcess) => unknown
): IInstallationSettingDefinition {
	return {
		key: globalSetting,
		area: InstallationSettingArea.MONITORING,
		kind,
		environmentVariable,
		globalSetting,
		effective
	};
}

const Kind = InstallationValueKind;

/**
 * The installation's effective configuration, as the platform reads it: limits, rate limits, registration, public
 * address, demo mode, queue mode and file storage from the environment, and the product analytics and error
 * tracking values, which the platform reads from the installation's global settings above the environment.
 */
export const INSTALLATION_SETTINGS: readonly IInstallationSettingDefinition[] = [
	fromEnvironment(
		InstallationSettingArea.PUBLIC_ADDRESS,
		Kind.URL,
		'API_BASE_URL',
		({ environment }) => environment.baseUrl
	),
	fromEnvironment(
		InstallationSettingArea.PUBLIC_ADDRESS,
		Kind.URL,
		'CLIENT_BASE_URL',
		({ environment }) => environment.clientBaseUrl
	),
	fromEnvironment(
		InstallationSettingArea.PUBLIC_ADDRESS,
		Kind.PORT,
		'API_PORT',
		({ environment }) => environment.port
	),
	fromEnvironment(
		InstallationSettingArea.REGISTRATION,
		Kind.SWITCH,
		'APP_USER_REGISTRATION',
		({ environment }) => environment.authSwitches?.userRegistration
	),
	fromEnvironment(
		InstallationSettingArea.REGISTRATION,
		Kind.SWITCH,
		'ALLOW_TENANTS_REGISTRATION',
		({ environment }) => environment.authSwitches?.tenantsRegistration
	),
	fromEnvironment(
		InstallationSettingArea.REGISTRATION,
		Kind.SWITCH,
		'ADMIN_PASSWORD_RESET',
		({ environment }) => environment.authSwitches?.adminPasswordReset
	),
	fromEnvironment(InstallationSettingArea.DEMO, Kind.SWITCH, 'DEMO', ({ environment }) => environment.demo),
	fromEnvironment(
		InstallationSettingArea.RATE_LIMITS,
		Kind.SWITCH,
		'THROTTLE_ENABLED',
		({ environment }) => environment.THROTTLE_ENABLED
	),
	fromEnvironment(
		InstallationSettingArea.RATE_LIMITS,
		Kind.NUMBER,
		'THROTTLE_TTL',
		({ environment }) => environment.THROTTLE_TTL
	),
	fromEnvironment(
		InstallationSettingArea.RATE_LIMITS,
		Kind.NUMBER,
		'THROTTLE_LIMIT',
		({ environment }) => environment.THROTTLE_LIMIT
	),
	fromEnvironment(
		InstallationSettingArea.SIGN_IN_LIMITS,
		Kind.NUMBER,
		'AUTH_MAX_FAILED_ATTEMPTS',
		({ environment }) => environment.AUTH_MAX_FAILED_ATTEMPTS
	),
	fromEnvironment(
		InstallationSettingArea.SIGN_IN_LIMITS,
		Kind.NUMBER,
		'AUTH_LOCKOUT_SECONDS',
		({ environment }) => environment.AUTH_LOCKOUT_SECONDS
	),
	fromEnvironment(InstallationSettingArea.UPLOADS, Kind.NUMBER, GRAPHQL_MAX_BODY_BYTES_ENV, ({ env }) =>
		resolveGraphqlBodyLimit(env)
	),
	// The same rule `AppModule` registers the queue connection by.
	fromEnvironment(
		InstallationSettingArea.QUEUES,
		Kind.SWITCH,
		'REDIS_ENABLED',
		({ env }) => env['REDIS_ENABLED'] === 'true'
	),
	// Whether this process runs scheduled and background work through queues: Redis on, and neither opt-out set.
	fromEnvironment(InstallationSettingArea.QUEUES, Kind.SWITCH, 'SCHEDULER_QUEUE_ENABLED', () =>
		isSchedulerQueueRootEnabled()
	),
	{
		...fromEnvironment(
			InstallationSettingArea.FILE_STORAGE,
			Kind.CHOICE,
			'FILE_PROVIDER',
			({ environment }) => environment.fileSystem?.name
		),
		choices: Object.values(FileStorageProviderEnum)
	},
	fromGlobalSetting(
		Kind.SWITCH,
		'posthogEnabled',
		'POSTHOG_ENABLED',
		({ environment }) => environment.posthog?.posthogEnabled ?? false
	),
	// The analytics services send to their default host while no address is named, a blank one included.
	fromGlobalSetting(
		Kind.URL,
		'posthogHost',
		'POSTHOG_HOST',
		({ environment }) => environment.posthog?.posthogHost || DEFAULT_POSTHOG_HOST
	),
	fromGlobalSetting(
		Kind.NUMBER,
		'posthogFlushInterval',
		'POSTHOG_FLUSH_INTERVAL',
		({ environment }) => environment.posthog?.posthogFlushInterval
	),
	fromGlobalSetting(Kind.SECRET, 'posthogKey', 'POSTHOG_KEY', ({ environment }) => environment.posthog?.posthogKey),
	// Error tracking reports while a DSN is configured, unless the installation's setting turns it off.
	fromGlobalSetting(Kind.SWITCH, 'sentryEnabled', undefined, ({ environment }) => Boolean(environment.sentry?.dsn)),
	fromEnvironment(
		InstallationSettingArea.MONITORING,
		Kind.SECRET,
		'SENTRY_DSN',
		({ environment }) => environment.sentry?.dsn
	),
	// Events are sent while both an address and a write key are configured, unless the installation turns it off.
	fromGlobalSetting(Kind.SWITCH, 'jitsuEnabled', undefined, ({ environment }) => {
		const hasHost = Boolean(environment.jitsu?.serverHost);
		const hasWriteKey = Boolean(environment.jitsu?.serverWriteKey);
		return hasHost && hasWriteKey;
	}),
	fromGlobalSetting(Kind.URL, 'jitsuHost', 'JITSU_SERVER_URL', ({ environment }) => environment.jitsu?.serverHost),
	fromGlobalSetting(
		Kind.SECRET,
		'jitsuWriteKey',
		'JITSU_SERVER_WRITE_KEY',
		({ environment }) => environment.jitsu?.serverWriteKey
	)
];

/** @returns The global settings the platform reads, which the installation settings page reads with them. */
export function installationGlobalSettingNames(): string[] {
	return INSTALLATION_SETTINGS.map((definition) => definition.globalSetting).filter((name): name is string =>
		Boolean(name)
	);
}

/**
 * Whether the console may change a value: only one the platform reads from the installation's global setting, and
 * never a secret, which keeps being changed where it is set today.
 *
 * @param definition The value.
 */
export function isWritableFromConsole(definition: IInstallationSettingDefinition): boolean {
	const readsGlobalSetting = Boolean(definition.globalSetting);
	const isSecret = definition.kind === InstallationValueKind.SECRET;
	return readsGlobalSetting && !isSecret;
}
