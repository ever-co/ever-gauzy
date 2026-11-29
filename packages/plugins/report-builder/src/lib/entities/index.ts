import { ReportDefinition } from './report-definition.entity';
import { ReportDefinitionVersion } from './report-definition-version.entity';

export * from './report-definition.entity';
export * from './report-definition-version.entity';

/** Every entity the plugin registers with both ORMs; their tables are created by the plugin's migrations. */
export const REPORT_BUILDER_ENTITIES = [ReportDefinition, ReportDefinitionVersion];
