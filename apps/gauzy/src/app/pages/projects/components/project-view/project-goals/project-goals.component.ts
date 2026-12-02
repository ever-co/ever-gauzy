import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges, OnDestroy, type SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { NbButtonModule, NbDialogService, NbIconModule, NbSpinnerModule, NbTooltipModule } from '@nebular/theme';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
	IEmployee,
	IGoal,
	IGoalGeneralSetting,
	IGoalTimeFrame,
	IKeyResult,
	IOrganizationProject,
	PermissionsEnum
} from '@gauzy/contracts';
import { ErrorHandlingService, GoalService, GoalSettingsService, KeyResultService, Store, ToastrService } from '@gauzy/ui-core/core';
import { GoalsComponentsModule } from '../../../../goals/goals-components.module';
import { EditObjectiveComponent } from '../../../../goals/edit-objective/edit-objective.component';
import { EditKeyResultsComponent } from '../../../../goals/edit-keyresults/edit-keyresults.component';
import { GoalProgressComponent } from '../../../../goals/goal-progress/goal-progress.component';
import { buildGoalRows, IGoalRow } from '../../../../goals/goal-rows';

/** The key-result statuses the list knows how to show (`KEY_RESULT_PAGE.UPDATE.STATUS.*`). */
const KEY_RESULT_STATUS_KEYS = ['ON_TRACK', 'NEEDS_ATTENTION', 'OFF_TRACK', 'NONE'];

/** What the list reads of each objective: its owner and lead, and its key results with theirs. */
const GOAL_RELATIONS = [
	'keyResults',
	'keyResults.owner',
	'keyResults.owner.user',
	'keyResults.lead',
	'keyResults.lead.user',
	'ownerEmployee',
	'ownerEmployee.user',
	'ownerTeam',
	'organization',
	'lead',
	'lead.user'
];

/** An objective linked to the project, with the key results that link it. */
interface IProjectGoal {
	goal: IGoal;
	keyResults: IKeyResult[];
}

/**
 * The project page's Goals tab: the objectives with a key result on this project, each with those key results.
 * An objective is linked to a project only through its key results, so one added here is saved with its first key
 * result on this project; a key result added here is on this project too.
 */
@Component({
	selector: 'ga-project-goals',
	templateUrl: './project-goals.component.html',
	styleUrls: [
		'../../../../employees/view-employee/view-employee.component.scss',
		'../../project-quick-look/project-quick-look.component.scss',
		'./project-goals.component.scss'
	],
	changeDetection: ChangeDetectionStrategy.Eager,
	standalone: true,
	imports: [
		CommonModule,
		RouterModule,
		NbButtonModule,
		NbIconModule,
		NbSpinnerModule,
		NbTooltipModule,
		TranslatePipe,
		// The objective and key result dialogs the Goals page opens.
		GoalsComponentsModule,
		GoalProgressComponent
	]
})
export class ProjectGoalsComponent implements OnChanges, OnDestroy {
	@Input() project: IOrganizationProject;
	@Input() organizationId: string;
	@Input() tenantId: string;
	@Input() organizationName: string;
	/** Bumped by the page's refresh: the list reads again, keeping what is on screen meanwhile. */
	@Input() reloadKey = 0;
	/** The project is archived: nothing is added to it. */
	@Input() archived = false;

	/** The Goals page, to see every objective. */
	readonly goalsLink = '/pages/goals';

	loading = false;
	failed = false;
	goals: IProjectGoal[] = [];
	/** The status, deadline and lateness of each objective and key result, by its id. */
	rows = new Map<string, IGoalRow>();
	/** A dialog is open, or its answer saving: a second press opens no second one. */
	busy = false;
	/** The objectives whose key results are hidden; the others show theirs, as they link the objective here. */
	private readonly collapsedGoalIds = new Set<string>();

	/** Every objective of the organization, for the objectives limit. */
	private objectiveCount = 0;
	private settings: IGoalGeneralSetting | null = null;
	private sequence = 0;
	private destroyed = false;

	constructor(
		private readonly goalService: GoalService,
		private readonly goalSettingsService: GoalSettingsService,
		private readonly keyResultService: KeyResultService,
		private readonly dialogService: NbDialogService,
		private readonly toastrService: ToastrService,
		private readonly errorHandlingService: ErrorHandlingService,
		private readonly store: Store,
		private readonly translateService: TranslateService,
		private readonly cdr: ChangeDetectorRef
	) {}

	ngOnChanges(changes: SimpleChanges): void {
		// The page passes the project again after a refresh: only another project, or organization, starts empty.
		const project = changes['project'];
		const otherProject = !!project && project.previousValue?.id !== project.currentValue?.id;
		if (otherProject || changes['organizationId'] || changes['reloadKey']) {
			void this.load(!otherProject && !changes['organizationId']);
		}
	}

	ngOnDestroy(): void {
		this.destroyed = true;
	}

	isExpanded(goal: IGoal): boolean {
		return !this.collapsedGoalIds.has(goal.id);
	}

	/** The row's chevron, or a click on the row: shows or hides the objective's key results. */
	toggleExpanded(goal: IGoal): void {
		if (this.collapsedGoalIds.has(goal.id)) {
			this.collapsedGoalIds.delete(goal.id);
		} else {
			this.collapsedGoalIds.add(goal.id);
		}
	}

	/** Enter on the row itself toggles it; Enter on one of its buttons is the button's own. */
	onGoalRowEnter(event: Event, goal: IGoal): void {
		if (event.target === event.currentTarget) this.toggleExpanded(goal);
	}

	/** As the Goals page's actions: the objectives' edit permission. */
	get canEdit(): boolean {
		return this.store.hasPermission(PermissionsEnum.GOALS_EDIT) && !this.archived;
	}

	/**
	 * Reads the organization's objectives and keeps those with a key result on the project.
	 *
	 * @param keep Keep the list on screen while it is read again.
	 */
	async load(keep = false): Promise<void> {
		const { organizationId, tenantId } = this;
		const projectId = this.project?.id;
		if (!projectId || !organizationId) return;
		const sequence = ++this.sequence;
		this.loading = true;
		this.failed = false;
		if (!keep) this.goals = [];
		try {
			const [response, settings, timeFrames] = await Promise.all([
				this.goalService.getAllGoals(GOAL_RELATIONS, { organizationId, tenantId }),
				this.goalSettingsService
					.getAllGeneralSettings({ organization: { id: organizationId }, tenantId })
					.then((res) => res?.items?.[res.items.length - 1] ?? null)
					.catch((): IGoalGeneralSetting | null => null),
				// Without them the rows only miss the deadlines their time frames give.
				this.goalSettingsService
					.getAllTimeFrames({ organization: { id: organizationId } })
					.then((res) => res?.items ?? [])
					.catch((): IGoalTimeFrame[] => [])
			]);
			if (sequence !== this.sequence) return;
			const items = response?.items ?? [];
			this.settings = settings;
			this.objectiveCount = items.length;
			// The status and deadline of each objective and key result, worked out as the Goals page does.
			this.rows = buildGoalRows(items, timeFrames);
			this.goals = items
				.map((goal) => ({
					goal,
					keyResults: (goal.keyResults ?? []).filter((keyResult) => keyResult.projectId === projectId)
				}))
				.filter(({ keyResults }) => keyResults.length > 0)
				.sort(
					(a, b) =>
						(a.goal.deadline || '').localeCompare(b.goal.deadline || '') ||
						a.goal.name.localeCompare(b.goal.name)
				);
		} catch {
			if (sequence !== this.sequence) return;
			this.failed = true;
		} finally {
			if (sequence === this.sequence) {
				this.loading = false;
				this.cdr.markForCheck();
			}
		}
	}

	/**
	 * Adds an objective with its first key result on this project, which is what links the objective here. The
	 * objective is saved only once its key result is given: cancelling either dialog saves nothing.
	 */
	async addObjective(): Promise<void> {
		if (!this.canEdit || this.busy) return;
		if (this.settings && this.settings.maxObjectives <= this.objectiveCount) {
			this.limitReached('TOASTR.MESSAGE.MAX_OBJECTIVE_LIMIT');
			return;
		}
		this.busy = true;
		try {
			const objective = await firstValueFrom(
				this.dialogService.open(EditObjectiveComponent, {
					hasScroll: true,
					context: {
						data: null,
						orgId: this.organizationId,
						orgName: this.organizationName,
						settings: this.settings
					},
					closeOnBackdropClick: false
				}).onClose
			);
			if (!objective || this.destroyed) return;
			const keyResult = await this.openKeyResultDialog(null, objective.deadline);
			if (!keyResult || this.destroyed) return;
			// The services show their own errors.
			const goal = await this.goalService
				.createGoal({ ...objective, organizationId: this.organizationId, progress: 0 })
				.catch((): IGoal | null => null);
			if (!goal?.id) return;
			try {
				await this.keyResultService.createKeyResult({ ...keyResult, goalId: goal.id, projectId: this.project.id });
			} catch {
				// Without its key result the objective would not be on this project: it is taken back.
				await this.goalService.delete(goal.id).catch(() => undefined);
				return;
			}
			this.objectiveCount++;
			this.toastrService.success('TOASTR.MESSAGE.OBJECTIVE_ADDED');
			void this.load(true);
		} catch (error) {
			this.errorHandlingService.handleError(error);
		} finally {
			this.busy = false;
		}
	}

	/** Adds a key result on this project to the objective. */
	async addKeyResult(goal: IGoal): Promise<void> {
		if (!this.canEdit || this.busy) return;
		if (this.settings && this.settings.maxKeyResults <= (goal.keyResults?.length ?? 0)) {
			this.limitReached('TOASTR.MESSAGE.MAX_KEY_RESULT_LIMIT');
			return;
		}
		this.busy = true;
		try {
			const response = await this.openKeyResultDialog(null, goal.deadline);
			if (!response || this.destroyed) return;
			// The service shows its own error.
			const keyResult = await this.keyResultService
				.createKeyResult({ ...response, goalId: goal.id, projectId: this.project.id })
				.catch((): IKeyResult | null => null);
			if (!keyResult) return;
			this.toastrService.success('TOASTR.MESSAGE.KEY_RESULT_ADDED');
			void this.load(true);
		} catch (error) {
			this.errorHandlingService.handleError(error);
		} finally {
			this.busy = false;
		}
	}

	/**
	 * Edits one of the objective's key results in the Goals page's dialog; the objective's progress is written again
	 * with it, as the Goals page does.
	 */
	async editKeyResult(goal: IGoal, keyResult: IKeyResult): Promise<void> {
		if (!this.canEdit || this.busy) return;
		this.busy = true;
		try {
			const response = await this.openKeyResultDialog(keyResult, goal.deadline);
			if (!response || this.destroyed) return;
			// The objective is written without its key results, which `PUT /goals/:id` does not take.
			const { keyResults, ...goalData } = goal;
			goalData.progress = this.goalProgressOf(keyResults ?? []);
			await this.goalService.update(goal.id, goalData as IGoal);
			// Kept on this project whatever the dialog answers, so the key result stays on this tab.
			const keyResultData = { ...response, projectId: this.project.id };
			delete keyResultData.goal;
			delete keyResultData.updates;
			await this.keyResultService.update(keyResult.id, keyResultData);
			this.toastrService.success('TOASTR.MESSAGE.KEY_RESULT_UPDATED');
			void this.load(true);
		} catch (error) {
			this.errorHandlingService.handleError(error);
		} finally {
			this.busy = false;
		}
	}

	/**
	 * Opens the Goals page's key result dialog with this project shown and locked in it; resolves to what the dialog
	 * answers on Save, or to nothing.
	 *
	 * @param keyResult The key result to edit, or none for a new one.
	 * @param goalDeadline The time frame of its objective.
	 */
	private openKeyResultDialog(keyResult: IKeyResult | null, goalDeadline: string): Promise<any> {
		return firstValueFrom(
			this.dialogService.open(EditKeyResultsComponent, {
				hasScroll: true,
				context: {
					data: keyResult,
					orgId: this.organizationId,
					orgName: this.organizationName,
					goalDeadline,
					settings: this.settings,
					project: { id: this.project.id, name: this.project.name }
				},
				closeOnBackdropClick: false
			}).onClose
		);
	}

	/** The objective's progress from its key results', by their weights, as the Goals page has it. */
	private goalProgressOf(keyResults: IKeyResult[]): number {
		const weightTotal = keyResults.reduce((total, { weight }) => total + (Number(weight) || 0), 0);
		if (!weightTotal) return 0;
		const progressTotal = keyResults.reduce(
			(total, { progress, weight }) => total + (Number(progress) || 0) * (Number(weight) || 0),
			0
		);
		return Math.round(progressTotal / weightTotal);
	}

	private limitReached(message: string): void {
		this.toastrService.info(message, 'TOASTR.TITLE.MAX_LIMIT_REACHED');
	}

	/** Who owns the objective: its employee, its team, or the organization. */
	ownerOf(goal: IGoal): string {
		return this.employeeName(goal.ownerEmployee) || goal.ownerTeam?.name || goal.organization?.name || '';
	}

	employeeName(employee?: IEmployee): string {
		return employee?.user?.name || employee?.fullName || '';
	}

	/** The day a row is due, saying so when that has passed, as the Goals page's title has it. */
	deadlineTitle(row?: IGoalRow): string {
		if (!row?.deadline) return '';
		const date = row.deadline.toLocaleDateString(this.translateService.getCurrentLang(), {
			year: 'numeric',
			month: 'short',
			day: 'numeric'
		});
		return row.overdue
			? `${this.translateService.instant('DASHBOARD_PAGE.PROJECT_MANAGEMENT_VIEW.OVERDUE')}: ${date}`
			: date;
	}

	/** A key result's status as its `KEY_RESULT_PAGE.UPDATE.STATUS` key; one never reported reads as None. */
	statusKey(status?: string): string {
		const key = (status || 'none').trim().toUpperCase().replace(/\s+/g, '_');
		return KEY_RESULT_STATUS_KEYS.includes(key) ? key : 'NONE';
	}
}
