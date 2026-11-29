/**
 * The kernel barrel boots the whole application graph; the migration reads only the dialect helpers, so the
 * barrel is the helpers' own module here.
 */
jest.mock('@gauzy/core', () => jest.requireActual('@gauzy/core/src/lib/database/migration-helpers'));

import { COMMERCE_CATALOGUE } from '@gauzy/core/src/lib/feature/commerce-feature-catalogue';
import { SeedPricingRulesFeature1791000023105 } from './migrations/1791000023105-SeedPricingRulesFeature';
import { PricingFeatureDatabase, testDialects } from './testing/pricing-feature-database';

const PRICING_FEATURE = '00000000-0000-4000-8000-0000000f0001';
const RULES_FEATURE_FROM_CORE_SEED = '00000000-0000-4000-8000-0000000f0002';
const ACME = '00000000-0000-4000-8000-00000000a001';

describe.each(testDialects())('SeedPricingRulesFeature1791000023105 on %s', (dialect) => {
	let database: PricingFeatureDatabase;

	const rulesRows = async () => (await database.features()).filter((row) => row['code'] === 'FEATURE_PRICING_RULES');

	beforeEach(async () => {
		jest.spyOn(console, 'log').mockImplementation(() => undefined);
		database = await PricingFeatureDatabase.open(dialect);
		await database.addTenant(ACME);
		await database.addFeature(PRICING_FEATURE, 'FEATURE_PRICING');
		await database.addToggle('00000000-0000-4000-8000-0000000c0001', ACME, PRICING_FEATURE, true);
	});

	afterEach(async () => {
		jest.restoreAllMocks();
		await database?.close();
	});

	it('writes the catalogue row an existing installation lacks, as the core catalogue states it', async () => {
		await database.migrate(new SeedPricingRulesFeature1791000023105(), 'up');

		const catalogued = COMMERCE_CATALOGUE.find((entry) => entry.code === 'FEATURE_PRICING_RULES');
		const rows = await rulesRows();

		expect(rows).toHaveLength(1);
		expect(rows[0]).toEqual(
			expect.objectContaining({
				name: catalogued?.name,
				description: catalogued?.description,
				image: catalogued?.image,
				link: catalogued?.link,
				status: catalogued?.status,
				icon: catalogued?.icon
			})
		);
	});

	it('writes no toggle, so the code stays off for every tenant until one switches it on', async () => {
		const before = await database.toggles();

		await database.migrate(new SeedPricingRulesFeature1791000023105(), 'up');

		expect(await database.toggles()).toEqual(before);
	});

	it('leaves the row a fresh installation got from the core seed, and runs twice without a second row', async () => {
		await database.addFeature(RULES_FEATURE_FROM_CORE_SEED, 'FEATURE_PRICING_RULES');

		await database.migrate(new SeedPricingRulesFeature1791000023105(), 'up');
		await database.migrate(new SeedPricingRulesFeature1791000023105(), 'up');

		expect((await rulesRows()).map((row) => row['id'])).toEqual([RULES_FEATURE_FROM_CORE_SEED]);
	});

	it('keeps the row on the way down, and the way up again finds it', async () => {
		await database.migrate(new SeedPricingRulesFeature1791000023105(), 'up');
		const [written] = await rulesRows();

		await database.migrate(new SeedPricingRulesFeature1791000023105(), 'down');
		await database.migrate(new SeedPricingRulesFeature1791000023105(), 'up');

		expect((await rulesRows()).map((row) => row['id'])).toEqual([written['id']]);
	});
});
