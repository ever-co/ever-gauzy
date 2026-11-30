/** How the variable of a deployment switch is set. Its value is never repeated: it could be anything typed. */
export enum DeploymentSwitchSetting {
	/** Exactly `true`. */
	ON = 'ON',
	/** Exactly `false`. */
	OFF = 'OFF',
	/** Unset or empty: the switch's default applies. */
	UNSET = 'UNSET',
	/** Any other value: the plugin keeps its default and says so once in its boot log. */
	UNRECOGNIZED = 'UNRECOGNIZED'
}

/** How a plugin reads its switch's variable, which the console reads it by too. */
export enum DeploymentSwitchRule {
	/** Only `true` and `false` count, exactly as typed. */
	EXACT = 'EXACT',
	/** Blanks around the value are ignored. */
	TRIMMED = 'TRIMMED'
}

/** A variable the API reads at boot to load a plugin or leave it out. */
export interface IDeploymentSwitch {
	readonly environmentVariable: string;
	/** How its plugin reads the variable; `EXACT` when left out. */
	readonly rule?: DeploymentSwitchRule;
	/** The plugins it loads, by class name. */
	readonly plugins: readonly string[];
	/** Whether the plugins are loaded while the variable is unset. */
	readonly defaultEnabled: boolean;
	/**
	 * The feature codes of its plugins that the core catalogue declares. The codes a loaded plugin contributes
	 * itself are read from the plugin.
	 */
	readonly featureCodes?: readonly string[];
}

function offByDefault(environmentVariable: string, plugins: string[], featureCodes: string[] = []): IDeploymentSwitch {
	return { environmentVariable, plugins, defaultEnabled: false, featureCodes };
}

/**
 * The switches of the plugins `apps/api/src/plugins.ts` loads only when the deployment says so. A switch is set in
 * the environment and read once at boot; no route changes it.
 */
export const DEPLOYMENT_SWITCHES: readonly IDeploymentSwitch[] = [
	{ environmentVariable: 'EVER_STATS_ENABLED', plugins: ['EverStatsPlugin'], defaultEnabled: true, featureCodes: [] },
	offByDefault('EVER_CONNECT_ENABLED', ['EverConnectPlugin']),
	offByDefault('EVER_WORKS_ENABLED', ['IntegrationEverWorksPlugin']),
	offByDefault('LINEAR_ENABLED', ['IntegrationLinearPlugin']),
	offByDefault('ASANA_ENABLED', ['IntegrationAsanaPlugin']),
	offByDefault('TRELLO_ENABLED', ['IntegrationTrelloPlugin']),
	offByDefault('JIRA_ENABLED', ['IntegrationJiraCloudPlugin']),
	offByDefault('ZITADEL_ENABLED', ['AuthZitadelPlugin']),
	offByDefault('KEYCLOAK_ENABLED', ['AuthKeycloakPlugin']),
	offByDefault('OIDC_ENABLED', ['AuthOidcPlugin']),
	offByDefault('GAUZY_INBOX_ENABLED', ['InboxPlugin']),
	offByDefault('GAUZY_INBOX_EMAIL_ENABLED', ['InboxEmailPlugin']),
	offByDefault('GAUZY_INBOX_NOTIFICATION_EMAIL_ENABLED', ['InboxDeliveryPlugin']),
	offByDefault('GAUZY_INBOX_WEB_PUSH_ENABLED', ['InboxDeliveryPlugin']),
	offByDefault('GAUZY_REALTIME_ENABLED', ['RealtimePlugin']),
	offByDefault('GAUZY_CHAT_ENABLED', ['ChatPlugin'], ['FEATURE_CHAT']),
	offByDefault('GAUZY_TASK_AUTOMATIONS_ENABLED', ['TaskAutomationsPlugin']),
	offByDefault('GAUZY_REPORT_BUILDER_ENABLED', ['ReportBuilderPlugin'], ['FEATURE_REPORT_BUILDER']),
	offByDefault('GAUZY_INTEGRATION_HUB_ENABLED', ['IntegrationHubPlugin'], ['FEATURE_INTEGRATION_HUB']),
	offByDefault(
		'GAUZY_ADVANCED_ACCESS_ENABLED',
		['AdvancedAccessPlugin'],
		['FEATURE_ADVANCED_ACCESS', 'FEATURE_ACCESS_RECORD_RULES', 'FEATURE_ACCESS_DIRECTORY', 'FEATURE_ACCESS_PRIVACY']
	),
	// The live docs read their switch trimmed (`isDocsLiveEnabled`), unlike every other plugin here.
	{ ...offByDefault('GAUZY_DOCS_LIVE_ENABLED', ['DocsLivePlugin']), rule: DeploymentSwitchRule.TRIMMED },
	offByDefault('EMAIL_PROVIDER_RESEND_ENABLED', ['EmailProviderResendPlugin']),
	offByDefault('EMAIL_PROVIDER_POSTMARK_ENABLED', ['EmailProviderPostmarkPlugin']),
	offByDefault('EMAIL_PROVIDER_MAILGUN_ENABLED', ['EmailProviderMailgunPlugin']),
	offByDefault('EMAIL_PROVIDER_SENDGRID_ENABLED', ['EmailProviderSendGridPlugin']),
	offByDefault('EMAIL_PROVIDER_SES_ENABLED', ['EmailProviderSesPlugin'])
];

function valueAsRead(raw: string | undefined, rule: DeploymentSwitchRule): string | undefined {
	const isTrimmed = rule === DeploymentSwitchRule.TRIMMED;
	if (isTrimmed && typeof raw === 'string') {
		return raw.trim();
	}
	return raw;
}

/**
 * How a switch's variable is set, by the rule its plugin reads it with: only `true` and `false` count.
 *
 * @param raw The variable's value.
 * @param rule How the switch's plugin reads it.
 */
export function deploymentSwitchSettingOf(
	raw: string | undefined,
	rule: DeploymentSwitchRule = DeploymentSwitchRule.EXACT
): DeploymentSwitchSetting {
	const value = valueAsRead(raw, rule);
	const isUnset = value === undefined || value === '';
	if (isUnset) {
		return DeploymentSwitchSetting.UNSET;
	}
	if (value === 'true') {
		return DeploymentSwitchSetting.ON;
	}
	if (value === 'false') {
		return DeploymentSwitchSetting.OFF;
	}
	return DeploymentSwitchSetting.UNRECOGNIZED;
}

/**
 * Whether the switch asks for its plugins: `true`, or its default while unset or not understood. Some plugins need
 * more than their switch (the Inbox's email under the Inbox, a sign-in provider under its client settings), so a
 * switch is on in a process only where its plugins are loaded too.
 *
 * @param entry The switch.
 * @param setting How its variable is set.
 */
export function isAskedFor(entry: IDeploymentSwitch, setting: DeploymentSwitchSetting): boolean {
	if (setting === DeploymentSwitchSetting.ON) {
		return true;
	}
	if (setting === DeploymentSwitchSetting.OFF) {
		return false;
	}
	return entry.defaultEnabled;
}

/**
 * Whether another switch loads one of the switch's plugins too, so that only the switches' own settings tell apart
 * which of them is on.
 *
 * @param entry The switch.
 */
export function sharesItsPlugins(entry: IDeploymentSwitch): boolean {
	const others = DEPLOYMENT_SWITCHES.filter((other) => other !== entry);
	return others.some((other) => other.plugins.some((name) => entry.plugins.includes(name)));
}
