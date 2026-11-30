import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ITenantSetting } from '@gauzy/contracts';
import { ApiErrorCode, ApiException, SettingSource, TenantSettingService } from '@gauzy/core';
import { INSTALLATION_PROCESS, IInstallationProcess } from './installation-process';
import {
	IInstallationSettingDefinition,
	INSTALLATION_SETTINGS,
	installationGlobalSettingNames,
	isWritableFromConsole
} from './installation-settings.registry';
import { InstallationValueKind, presentValue, withoutCredentials } from './installation-value-mask';
import { IInstallationSettingView, InstallationValueSource } from './installation.types';

type GlobalSettings = Record<string, string | null | undefined>;

/** A stored global value, decoded to the kind its reader reads it as: only `true` turns a switch on. */
function decodeGlobalValue(kind: InstallationValueKind, stored: string): unknown {
	if (kind === InstallationValueKind.SWITCH) {
		return stored === 'true';
	}
	return stored;
}

function hasGlobalValue(definition: IInstallationSettingDefinition, globals: GlobalSettings): boolean {
	if (!definition.globalSetting) {
		return false;
	}
	const stored = globals[definition.globalSetting];
	return stored !== undefined && stored !== null;
}

function isStatedInEnvironment(definition: IInstallationSettingDefinition, env: IInstallationProcess['env']): boolean {
	if (!definition.environmentVariable) {
		return false;
	}
	const stated = env[definition.environmentVariable];
	return typeof stated === 'string' && stated.trim() !== '';
}

/** Whether the reader of a value set in the environment refused it and uses its default instead. */
function isEnvironmentIgnored(definition: IInstallationSettingDefinition, installation: IInstallationProcess): boolean {
	const isStated = isStatedInEnvironment(definition, installation.env);
	if (!isStated || !definition.takesEnvironment) {
		return false;
	}
	return !definition.takesEnvironment(installation);
}

function refusedKey(key: string): ApiException {
	return new ApiException(
		HttpStatus.BAD_REQUEST,
		ApiErrorCode.VALIDATION_UNKNOWN_FIELD,
		`${key} is not an installation setting the console can change: only the values the platform reads from the installation's global settings, secrets aside.`
	);
}

function refusedValue(key: string, expected: string): ApiException {
	return new ApiException(HttpStatus.BAD_REQUEST, ApiErrorCode.VALIDATION_FAILED, `${key} must be ${expected}.`);
}

function switchToStore(key: string, value: unknown): string {
	const isBoolean = typeof value === 'boolean';
	const isSwitchText = value === 'true' || value === 'false';
	if (!isBoolean && !isSwitchText) {
		throw refusedValue(key, 'true or false');
	}
	return String(value);
}

function numberToStore(key: string, value: unknown): string {
	// Checked before converting: `Number` throws on an object whose `toString` is not a function.
	const isNumeric = typeof value === 'number' || typeof value === 'string';
	if (!isNumeric) {
		throw refusedValue(key, 'a positive whole number');
	}
	const number = Number(value);
	const isPositiveWhole = Number.isInteger(number) && number > 0;
	if (!isPositiveWhole) {
		throw refusedValue(key, 'a positive whole number');
	}
	return String(number);
}

/** An address is stored only as the console would show it: a web address without credentials, query or fragment. */
function urlToStore(key: string, value: unknown): string {
	const address = withoutCredentials(value);
	const isUnchanged = typeof value === 'string' && address === value.trim();
	if (!isUnchanged) {
		throw refusedValue(key, 'an http or https address without credentials, query or fragment');
	}
	return address;
}

/** A value in the form the global settings store holds it, refused when it is not of its setting's kind. */
function valueToStore(definition: IInstallationSettingDefinition, value: unknown): string {
	switch (definition.kind) {
		case InstallationValueKind.SWITCH:
			return switchToStore(definition.key, value);
		case InstallationValueKind.NUMBER:
			return numberToStore(definition.key, value);
		case InstallationValueKind.URL:
			return urlToStore(definition.key, value);
		default:
			throw refusedKey(definition.key);
	}
}

/** The global setting rows a change writes, every value checked before anything is written. */
function rowsToWrite(values: Record<string, unknown>): Record<string, string> {
	const rows: Record<string, string> = {};
	for (const [key, value] of Object.entries(values ?? {})) {
		const definition = INSTALLATION_SETTINGS.find((candidate) => candidate.key === key);
		const isWritable = Boolean(definition) && isWritableFromConsole(definition);
		if (!isWritable) {
			throw refusedKey(key);
		}
		rows[definition.globalSetting] = valueToStore(definition, value);
	}
	return rows;
}

/**
 * The installation's effective configuration for its operator, each value with where it comes from: the
 * installation's global setting where the platform reads one above the environment, the environment, or the default
 * the platform falls back to. A secret is never answered, only whether it is set, and every other value only in a
 * form that cannot carry a credential.
 *
 * Changes go through the global settings store and its operator rule (`TenantSettingService`, the writer behind
 * `POST /tenant-setting/global`), and only for the values the platform reads from it. No environment variable is
 * ever written.
 */
@Injectable()
export class InstallationSettingsService {
	constructor(
		private readonly tenantSettings: TenantSettingService,
		@Inject(INSTALLATION_PROCESS) private readonly installation: IInstallationProcess
	) {}

	/** Every value of the installation settings page. */
	async list(): Promise<IInstallationSettingView[]> {
		const globals: GlobalSettings = await this.tenantSettings.getGlobalSettings(installationGlobalSettingNames());
		return INSTALLATION_SETTINGS.map((definition) => this.viewOf(definition, globals));
	}

	/**
	 * Writes the installation's global settings the change names, by the operator rule of the global settings.
	 *
	 * @param values The new values, by setting key.
	 * @returns Every value of the page, as read after the change.
	 * @throws ApiException 400 when a key is not a value the console can change, or a value is not of its kind;
	 * nothing is written then.
	 */
	async update(values: Record<string, unknown>): Promise<IInstallationSettingView[]> {
		const rows = rowsToWrite(values);
		const hasChange = Object.keys(rows).length > 0;
		if (hasChange) {
			await this.tenantSettings.assertMayWriteGlobalSettings();
			await this.tenantSettings.saveGlobalSettings(rows as ITenantSetting);
		}
		return this.list();
	}

	private viewOf(definition: IInstallationSettingDefinition, globals: GlobalSettings): IInstallationSettingView {
		const source = this.sourceOf(definition, globals);
		const value = this.valueOf(definition, globals, source);
		const presented = presentValue({
			names: [definition.key, definition.environmentVariable, definition.globalSetting],
			kind: definition.kind,
			value,
			choices: definition.choices
		});
		return {
			key: definition.key,
			area: definition.area,
			kind: definition.kind,
			environmentVariable: definition.environmentVariable ?? null,
			globalSetting: definition.globalSetting ?? null,
			source,
			environmentIgnored: isEnvironmentIgnored(definition, this.installation),
			...presented,
			writable: isWritableFromConsole(definition)
		};
	}

	private sourceOf(definition: IInstallationSettingDefinition, globals: GlobalSettings): InstallationValueSource {
		if (hasGlobalValue(definition, globals)) {
			return SettingSource.GLOBAL;
		}
		const isStated = isStatedInEnvironment(definition, this.installation.env);
		const isTaken = isStated && !isEnvironmentIgnored(definition, this.installation);
		if (isTaken) {
			return SettingSource.ENVIRONMENT;
		}
		return SettingSource.DEFAULT;
	}

	private valueOf(
		definition: IInstallationSettingDefinition,
		globals: GlobalSettings,
		source: InstallationValueSource
	): unknown {
		if (source === SettingSource.GLOBAL) {
			return decodeGlobalValue(definition.kind, globals[definition.globalSetting]);
		}
		return definition.effective(this.installation);
	}
}
