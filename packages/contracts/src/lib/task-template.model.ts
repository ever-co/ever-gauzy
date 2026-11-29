import { IBasePerTenantAndOrganizationEntityModel, ID } from './base-entity.model';

/**
 * What a task template plans: a project, an employee's onboarding, or an employee's separation. One template
 * engine serves all three; the feature that owns a kind keeps its own facts beside the template.
 */
export enum TaskTemplateKindEnum {
	PROJECT = 'PROJECT',
	HR_ONBOARDING = 'HR_ONBOARDING',
	HR_SEPARATION = 'HR_SEPARATION'
}

/**
 * How a dependency ties its two tasks: the next one starts when the first finishes, starts with it, or finishes
 * with it.
 */
export enum TaskTemplateDependencyKindEnum {
	FINISH_TO_START = 'FS',
	START_TO_START = 'SS',
	FINISH_TO_FINISH = 'FF'
}

/**
 * A reusable plan of tasks with their offsets, durations, parents and dependencies.
 *
 * `isActive` is the base entity's flag: an inactive template keeps its tasks but cannot be instantiated.
 */
export interface ITaskTemplate extends IBasePerTenantAndOrganizationEntityModel {
	kind: TaskTemplateKindEnum;
	name: string;
	description?: string | null;
	/** Optimistic-concurrency version, 1 for a new template. */
	version?: number;
	tasks?: ITaskTemplateTask[];
	dependencies?: ITaskTemplateDependency[];
}

/**
 * One task of a template. Tasks name each other by `key`, unique within the template, so a template can be copied
 * and instantiated without ids.
 */
export interface ITaskTemplateTask extends IBasePerTenantAndOrganizationEntityModel {
	template?: ITaskTemplate;
	templateId: ID;
	key: string;
	/** The `key` of the parent task in the same template. */
	parentKey?: string | null;
	/** The key of a module the owning feature defines for the template. */
	moduleKey?: string | null;
	title: string;
	description?: string | null;
	issueTypeId?: ID | null;
	/** Working days from the anchor date to the start; a negative offset counts back from it. */
	offsetDays: number;
	/** Working days the task lasts; 0 for a milestone, which starts and ends on its start day. */
	durationDays: number;
	/** Estimated effort, in hours. */
	estimate?: number | null;
	weight?: number | null;
	isMilestone?: boolean;
	/** The role whose holder the owning feature assigns the task to. */
	assigneeRoleId?: ID | null;
	sortOrder: number;
}

/**
 * A dependency between two tasks of a template, by their keys: `toKey` waits on `fromKey`.
 */
export interface ITaskTemplateDependency extends IBasePerTenantAndOrganizationEntityModel {
	template?: ITaskTemplate;
	templateId: ID;
	fromKey: string;
	toKey: string;
	kind: TaskTemplateDependencyKindEnum;
	/** Working days between the two tasks the kind ties; negative for an overlap. */
	lagDays: number;
}
