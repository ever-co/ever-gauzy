import { DynamicModule, Injectable, Logger, Type } from '@nestjs/common';
import type {
	IDashboardTemplateDeclaration,
	IReportDatasetDeclaration,
	IReportDefinitionDeclaration
} from '@gauzy/contracts';
import { getReportContributionsFromPlugins } from '@gauzy/plugin';
import {
	IPluginDeclarationReporter,
	PluginDeclarationList,
	PluginDeclarationRefusal,
	PluginDeclarationRegistry,
	checkDeclarationVersion
} from './plugin-declaration-list';

/**
 * Registry of the datasets, report definitions and dashboard templates the loaded plugins declare.
 *
 * The registry only unions the declarations; the report builder is what runs them. Without the
 * report builder loaded the declarations are listed and nothing else reads them.
 */
@Injectable()
export class PluginReportRegistry extends PluginDeclarationRegistry {
	protected readonly logger = new Logger(PluginReportRegistry.name);
	protected readonly noun = 'report declaration(s)';

	private readonly datasetList = new PluginDeclarationList<IReportDatasetDeclaration>('reports.datasets');
	private readonly definitionList = new PluginDeclarationList<IReportDefinitionDeclaration>('reports.definitions', [
		checkDeclarationVersion,
		checkCatalogueSlug
	]);
	private readonly templateList = new PluginDeclarationList<IDashboardTemplateDeclaration>(
		'reports.dashboardTemplates',
		[checkDeclarationVersion]
	);

	/**
	 * @returns Every declared dataset.
	 */
	datasets(): IReportDatasetDeclaration[] {
		return this.datasetList.all();
	}

	/**
	 * @returns Every shipped report definition.
	 */
	definitions(): IReportDefinitionDeclaration[] {
		return this.definitionList.all();
	}

	/**
	 * @returns Every shipped dashboard template.
	 */
	templates(): IDashboardTemplateDeclaration[] {
		return this.templateList.all();
	}

	/**
	 * @param key A dataset key.
	 * @returns The dataset, or `undefined` when no plugin declares it.
	 */
	dataset(key: string): IReportDatasetDeclaration | undefined {
		return this.datasetList.find(key);
	}

	/**
	 * @param key A definition key.
	 * @returns The definition with its shipped version, or `undefined` when no plugin ships it.
	 */
	definition(key: string): IReportDefinitionDeclaration | undefined {
		return this.definitionList.find(key);
	}

	/**
	 * @param key A dashboard template key.
	 * @returns The template with its shipped version, or `undefined` when no plugin ships it.
	 */
	template(key: string): IDashboardTemplateDeclaration | undefined {
		return this.templateList.find(key);
	}

	/**
	 * @param slug The `slug` of a catalogue report.
	 * @returns The definition that catalogue report opens, or `undefined` when none links to it.
	 */
	definitionByCatalogueSlug(slug: string): IReportDefinitionDeclaration | undefined {
		return this.definitionList.all().find((definition) => definition.catalogueSlug === slug);
	}

	protected register(plugins: Array<Type<unknown> | DynamicModule>): void {
		for (const { plugin, contribution } of getReportContributionsFromPlugins(plugins)) {
			this.datasetList.addAll(plugin, contribution.datasets);
			this.definitionList.addAll(plugin, contribution.definitions);
			this.templateList.addAll(plugin, contribution.dashboardTemplates);
		}
	}

	protected lists(): ReadonlyArray<IPluginDeclarationReporter> {
		return [this.datasetList, this.definitionList, this.templateList];
	}
}

/**
 * Refuses a definition that opens from a catalogue report another definition already opens from,
 * because a catalogue report opens exactly one definition.
 *
 * @param definition The definition to check.
 * @param accepted The definitions accepted so far.
 * @returns `DUPLICATE_CATALOGUE_SLUG`, or `null` when the slug is free or absent.
 */
function checkCatalogueSlug(
	definition: IReportDefinitionDeclaration,
	accepted: readonly IReportDefinitionDeclaration[]
): PluginDeclarationRefusal | null {
	const slug = definition.catalogueSlug;

	if (!slug) {
		return null;
	}

	const isTaken = accepted.some((other) => other.catalogueSlug === slug);

	if (isTaken) {
		return 'DUPLICATE_CATALOGUE_SLUG';
	}

	return null;
}
