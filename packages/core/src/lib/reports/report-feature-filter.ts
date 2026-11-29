import { Injectable } from '@nestjs/common';
import { FeatureEnum, ID, IReport, IReportCategory } from '@gauzy/contracts';
import { getORMType, MultiORMEnum } from '../core/utils';
import { FeatureService, IFeatureToggleScope } from '../feature/feature.service';
import { MikroOrmReportCategoryRepository } from './repository/mikro-orm-report-category.repository';
import { TypeOrmReportCategoryRepository } from './repository/type-orm-report-category.repository';

type KeyedCategory = Pick<IReportCategory, 'id' | 'featureKey'>;
type FilteredReport = Pick<IReport, 'featureKey' | 'categoryId'>;
type FilteredCategory = Pick<IReportCategory, 'id' | 'featureKey'> & { reports?: FilteredReport[] };

/** What the catalogue's keyed categories mean for one scope. */
interface ICategoryVerdicts {
	/** The feature code of each keyed category, by id. */
	readonly keys: ReadonlyMap<ID, string>;
	/** The keyed categories whose feature is off. */
	readonly hidden: ReadonlySet<ID>;
}

/**
 * Leaves out the report catalogue's categories and reports whose feature is off for a tenant.
 *
 * A feature that adds rows to the catalogue keys them with its feature code (`featureKey`). A report keyed on its own
 * follows its own key; a report without one follows its category's. Rows without any key, every row the platform
 * ships among them, are listed as before, and when no row carries a key no feature is looked up at all. The scope is
 * the request's unless the caller names one, as a new organization's report switches do.
 */
@Injectable()
export class ReportFeatureFilter {
	constructor(
		private readonly featureService: FeatureService,
		private readonly typeOrmReportCategoryRepository: TypeOrmReportCategoryRepository,
		private readonly mikroOrmReportCategoryRepository: MikroOrmReportCategoryRepository
	) {}

	/**
	 * @param reports Reports with their `featureKey` and `categoryId`.
	 * @param scope The tenant and organization to judge for; the request's when left out.
	 * @returns The reports whose own feature, or whose category's, is on; in the same order.
	 */
	async listedReports<T extends FilteredReport>(reports: T[], scope?: IFeatureToggleScope): Promise<T[]> {
		const categories = await this.categoryVerdicts(scope);
		return this.reportsListedWith(reports, categories, scope);
	}

	/**
	 * Categories are judged by id against the catalogue's own read, so a read that selected only some columns is
	 * judged the same; the reports a category was read with are judged too.
	 *
	 * @param categories Categories with their `id`.
	 * @param scope The tenant and organization to judge for; the request's when left out.
	 * @returns The categories whose feature is on, or that carry none, each with its listed reports; in the same order.
	 */
	async listedCategories<T extends FilteredCategory>(categories: T[], scope?: IFeatureToggleScope): Promise<T[]> {
		const verdicts = await this.categoryVerdicts(scope);
		const listed: T[] = [];
		for (const category of categories) {
			if (verdicts.hidden.has(category.id)) {
				continue;
			}
			if (Array.isArray(category.reports)) {
				category.reports = await this.reportsListedWith(category.reports, verdicts, scope);
			}
			listed.push(category);
		}
		return listed;
	}

	private async reportsListedWith<T extends FilteredReport>(
		reports: T[],
		categories: ICategoryVerdicts,
		scope?: IFeatureToggleScope
	): Promise<T[]> {
		const ownKeys = reports.map((report) => report.featureKey);
		const enabled = await this.enabledCodes(ownKeys, scope);
		return reports.filter((report) => isReportListed(report, categories, enabled));
	}

	/** The keyed categories of the catalogue and which of them are hidden for the scope. */
	private async categoryVerdicts(scope?: IFeatureToggleScope): Promise<ICategoryVerdicts> {
		const keys = new Map<ID, string>();
		for (const category of await this.readCategories()) {
			if (category.featureKey) {
				keys.set(category.id, category.featureKey);
			}
		}
		const enabled = await this.enabledCodes([...keys.values()], scope);
		const hidden = new Set<ID>();
		for (const [id, key] of keys) {
			if (!enabled.has(key)) {
				hidden.add(id);
			}
		}
		return { keys, hidden };
	}

	private async readCategories(): Promise<KeyedCategory[]> {
		if (getORMType() === MultiORMEnum.MikroORM) {
			return this.mikroOrmReportCategoryRepository.findAll();
		}
		return this.typeOrmReportCategoryRepository.find();
	}

	/** The codes among `codes` that are on for the scope, each asked once. */
	private async enabledCodes(
		codes: Array<string | null | undefined>,
		scope?: IFeatureToggleScope
	): Promise<Set<string>> {
		const distinct = new Set(codes.filter((code): code is string => Boolean(code)));
		const enabled = new Set<string>();
		for (const code of distinct) {
			if (await this.isEnabled(code, scope)) {
				enabled.add(code);
			}
		}
		return enabled;
	}

	private isEnabled(code: string, scope?: IFeatureToggleScope): Promise<boolean> {
		// Plugin feature codes are strings the core enum does not list; the lookup reads any stored code.
		const flag = code as FeatureEnum;
		if (scope) {
			return this.featureService.isFeatureEnabledIn(flag, scope);
		}
		return this.featureService.isFeatureEnabled(flag);
	}
}

/** A report keyed on its own follows its own key; otherwise its category's; with neither it is listed. */
function isReportListed(report: FilteredReport, categories: ICategoryVerdicts, enabled: ReadonlySet<string>): boolean {
	if (report.featureKey) {
		return enabled.has(report.featureKey);
	}
	return !categories.hidden.has(report.categoryId);
}

/** The reports `filter` lists; with no filter, as in a service built by hand, every report is listed. */
export async function listReportsThrough<T extends FilteredReport>(
	filter: ReportFeatureFilter | undefined,
	reports: T[],
	scope?: IFeatureToggleScope
): Promise<T[]> {
	if (!filter) {
		return reports;
	}
	return filter.listedReports(reports, scope);
}

/** The categories `filter` lists; with no filter every category is listed. */
export async function listCategoriesThrough<T extends FilteredCategory>(
	filter: ReportFeatureFilter | undefined,
	categories: T[]
): Promise<T[]> {
	if (!filter) {
		return categories;
	}
	return filter.listedCategories(categories);
}
