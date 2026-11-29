import { CreateReportDefinitionTables1791000037100 } from './migrations/1791000037100-CreateReportDefinitionTables';
import { CreateReportRunTables1791000037110 } from './migrations/1791000037110-CreateReportRunTables';
import { CreateReportSnapshotTables1791000037120 } from './migrations/1791000037120-CreateReportSnapshotTables';
import { CreateReportScheduleTables1791000037130 } from './migrations/1791000037130-CreateReportScheduleTables';
import { CreateReportDashboardTables1791000037140 } from './migrations/1791000037140-CreateReportDashboardTables';
import { SeedReportBuilderFeature1791000037150 } from './migrations/1791000037150-SeedReportBuilderFeature';

/** The report builder's migrations, in timestamp order; the platform merges them with every other package's. */
export const REPORT_BUILDER_MIGRATIONS = [
	CreateReportDefinitionTables1791000037100,
	CreateReportRunTables1791000037110,
	CreateReportSnapshotTables1791000037120,
	CreateReportScheduleTables1791000037130,
	CreateReportDashboardTables1791000037140,
	SeedReportBuilderFeature1791000037150
];
