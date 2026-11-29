/**
 * What a plugin declares to the report builder in code.
 *
 * Datasets, shipped definitions and dashboard templates are named by a stable key, `<domain>.<name>`,
 * so a user's clone, a dashboard card and a catalogue row keep naming the same declaration across
 * releases. The platform unions what every loaded plugin declares at boot.
 */

/**
 * A dataset: a source of rows a report reads.
 */
export interface IReportDatasetDeclaration {
	/** Stable key, `<domain>.<name>`; a record type dataset uses its record type key. */
	readonly key: string;
}

/**
 * A report definition a plugin ships.
 */
export interface IReportDefinitionDeclaration {
	/** Stable key, `<domain>.<name>`. */
	readonly key: string;

	/**
	 * Positive whole number, bumped whenever the shipped definition changes, so that the clones made
	 * from an earlier version are offered the change.
	 */
	readonly version: number;

	/** The `slug` of the catalogue report the definition opens from, when it has one. */
	readonly catalogueSlug?: string;
}

/**
 * A dashboard template a plugin ships.
 */
export interface IDashboardTemplateDeclaration {
	/** Stable key, `<domain>.<name>`. */
	readonly key: string;

	/**
	 * Positive whole number, bumped whenever the shipped template changes, so that the dashboards made
	 * from an earlier version are offered the change.
	 */
	readonly version: number;
}
