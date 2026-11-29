import { ReportDefinition } from './report-definition.entity';
import { ReportDefinitionVersion } from './report-definition-version.entity';
import { ReportMeasure } from './report-measure.entity';
import { ReportUserSetting } from './report-user-setting.entity';

export * from './report-definition.entity';
export * from './report-definition-version.entity';
export * from './report-measure.entity';
export * from './report-user-setting.entity';

/** Every entity the plugin registers with both ORMs; their tables are created by the plugin's migrations. */
export const REPORT_BUILDER_ENTITIES = [ReportDefinition, ReportDefinitionVersion, ReportMeasure, ReportUserSetting];
