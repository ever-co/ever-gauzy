import { Injectable } from '@nestjs/common';
import { FeatureEnum, ID, IReport, IReportCategory } from '@gauzy/contracts';
import { getORMType, MultiORMEnum } from '../core/utils';
import { FeatureService } from '../feature/feature.service';
import { MikroOrmReportCategoryRepository } from './repository/mikro-orm-report-category.repository';
import { TypeOrmReportCategoryRepository } from './repository/type-orm-report-category.repository';

type KeyedCategory = Pick<IReportCategory, 'id' | 'featureKey'>;

/**
 * Leaves out the report catalogue's categories and reports whose feature is off for the caller's tenant.
 *
 * A feature that adds rows to the catalogue keys them with its feature code (`featureKey`). A report keyed on its own
 * follows its own key; a report without one follows its category's. Rows without any key, every row the platform
 * ships among them, are listed as before, and when no row carries a key no feature is looked up at all.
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
	 * @returns The reports whose own feature, or whose category's, is on; in the same order.
	 */
	async listedReports<T extends Pick<IReport, 'featureKey' | 'categoryId'>>(reports: T[]): Promise<T[]> {
		const categoryKeys = await this.keyedCategories();
		const keyOf = (report: T) => reportFeatureKey(report, categoryKeys);
		const enabled = await this.enabledCodes(reports.map(keyOf));
		return reports.filter((report) => isListed(keyOf(report), enabled));
	}

	/**
	 * @param categories Categories with their `featureKey`.
	 * @returns The categories whose feature is on, or that carry none; in the same order.
	 */
	async listedCategories<T extends Pick<IReportCategory, 'featureKey'>>(categories: T[]): Promise<T[]> {
		const enabled = await this.enabledCodes(categories.map((category) => category.featureKey));
		return categories.filter((category) => isListed(category.featureKey, enabled));
	}

	/** The categories that carry a feature code, by id. */
	private async keyedCategories(): Promise<Map<ID, string>> {
		const keyed = new Map<ID, string>();
		for (const category of await this.readCategories()) {
			if (category.featureKey) {
				keyed.set(category.id, category.featureKey);
			}
		}
		return keyed;
	}

	private async readCategories(): Promise<KeyedCategory[]> {
		if (getORMType() === MultiORMEnum.MikroORM) {
			return this.mikroOrmReportCategoryRepository.findAll();
		}
		return this.typeOrmReportCategoryRepository.find();
	}

	/** The codes among `codes` that are on for the caller's tenant, each asked once. */
	private async enabledCodes(codes: Array<string | null | undefined>): Promise<Set<string>> {
		const distinct = new Set(codes.filter((code): code is string => Boolean(code)));
		const enabled = new Set<string>();
		for (const code of distinct) {
			// Plugin feature codes are strings the core enum does not list; the lookup reads any stored code.
			if (await this.featureService.isFeatureEnabled(code as FeatureEnum)) {
				enabled.add(code);
			}
		}
		return enabled;
	}
}

/** The code a report is listed by: its own, else its category's, else none. */
export function reportFeatureKey(
	report: Pick<IReport, 'featureKey' | 'categoryId'>,
	categoryKeys: ReadonlyMap<ID, string>
): string | null {
	if (report.featureKey) {
		return report.featureKey;
	}
	return categoryKeys.get(report.categoryId) ?? null;
}

function isListed(code: string | null | undefined, enabled: ReadonlySet<string>): boolean {
	if (!code) {
		return true;
	}
	return enabled.has(code);
}

/** The reports `filter` lists; with no filter, as in a service built by hand, every report is listed. */
export async function listReportsThrough<T extends Pick<IReport, 'featureKey' | 'categoryId'>>(
	filter: ReportFeatureFilter | undefined,
	reports: T[]
): Promise<T[]> {
	if (!filter) {
		return reports;
	}
	return filter.listedReports(reports);
}

/** The categories `filter` lists; with no filter every category is listed. */
export async function listCategoriesThrough<T extends Pick<IReportCategory, 'featureKey'>>(
	filter: ReportFeatureFilter | undefined,
	categories: T[]
): Promise<T[]> {
	if (!filter) {
		return categories;
	}
	return filter.listedCategories(categories);
}
