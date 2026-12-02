import {
	ChangeDetectionStrategy,
	ChangeDetectorRef,
	Component,
	ElementRef,
	Input,
	OnChanges,
	OnDestroy,
	ViewChild,
	type SimpleChanges
} from '@angular/core';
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
import { GoalDeleteConfirmComponent } from '../../../../goals/delete-confirm/delete-confirm.component';
import type { IGoalDetailsChange } from '../../../../goals/goal-details/goal-details.component';
import { KeyResultDetailsComponent } from '../../../../goals/keyresult-details/keyresult-details.component';
import { GoalProgressComponent } from '../../../../goals/goal-progress/goal-progress.component';
import { buildGoalRows, IGoalRow } from '../../../../goals/goal-rows';

/** The key-result statuses the list knows how to show (`KEY_RESULT_PAGE.UPDATE.STATUS.*`). */
const KEY_RESULT_STATUS_KEYS = ['ON_TRACK', 'NEEDS_ATTENTION', 'OFF_TRACK', 'NONE'];

/**
 * What is read of each objective: what the Goals page reads, so the list and the objective's details beside it
 * have the same owners, leads, key results, progress updates and alignments.
 */
const GOAL_RELATIONS = [
	'keyResults',
	'keyResults.updates',
	'keyResults.goal',
	'ownerEmployee',
	'ownerEmployee.user',
	'organization',
	'ownerTeam',
	'lead',
	'lead.user',
	'keyResults.owner',
	'keyResults.owner.user',
	'keyResults.lead',
	'keyResults.lead.user',
	'keyResults.kpi',
	'alignedKeyResult',
	'alignedKeyResult.goal',
	'alignedKeyResult.goal.ownerEmployee',
	'alignedKeyResult.goal.ownerEmployee.user',
	'alignedKeyResult.goal.organization',
	'alignedKeyResult.goal.ownerTeam',
	'alignedKeyResult.owner',
	'alignedKeyResult.lead',
	'alignedKeyResult.updates'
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
	/** Every objective read, for the details of the one open beside the list. */
	private allGoals: IGoal[] = [];
	/** The objective whose details are open beside the list, if any. */
	detailGoalId: string | null = null;

	/** The details column, when an objective is open. */
	@ViewChild('detailPane') readonly detailPane?: ElementRef<HTMLElement>;
	/**
	 * Below 1200px the details column lies over the list rather than beside it, as on the Goals page. While it does,
	 * the list is inert, so the keyboard cannot reach the controls hidden under the column.
	 */
	private readonly overlayQuery: MediaQueryList | null =
		typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 1200px)') : null;
	private readonly onOverlayChange = () => (this.detailOverlays = !!this.overlayQuery?.matches);
	detailOverlays = !!this.overlayQuery?.matches;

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
		private readonly cdr: ChangeDetectorRef,
		private readonly hostRef: ElementRef<HTMLElement>
	) {
		this.overlayQuery?.addEventListener('change', this.onOverlayChange);
	}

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
		this.overlayQuery?.removeEventListener('change', this.onOverlayChange);
	}

	/**
	 * The objective open beside the list, from the latest read: after every read the column is handed the fresh
	 * object, so its key results, progress and updates follow the list.
	 */
	get detailGoal(): IGoal | null {
		return this.detailGoalId ? (this.allGoals.find((goal) => goal.id === this.detailGoalId) ?? null) : null;
	}

	/** The details column is open and lies over the list. */
	get detailCoversList(): boolean {
		return this.detailOverlays && !!this.detailGoal;
	}

	/**
	 * Opens the objective's details beside the list, as on the Goals page. Where the column lies over the list, focus
	 * moves into it, since the list under it is inert.
	 */
	openGoalDetails(goal: IGoal): void {
		this.detailGoalId = goal.id;
		if (this.detailOverlays) {
			// Once the column has rendered.
			setTimeout(() => this.detailPane?.nativeElement.focus());
		}
	}

	/** Closes the details; focus inside them goes back to the objective's row, not to the page. */
	closeGoalDetails(): void {
		const goalId = this.detailGoalId;
		const pane = this.detailPane?.nativeElement;
		const focusWasInPane = !!pane && pane.contains(document.activeElement);
		this.detailGoalId = null;
		if (goalId && (focusWasInPane || this.detailOverlays)) {
			// Once the list is no longer inert.
			setTimeout(() =>
				this.hostRef.nativeElement.querySelector<HTMLElement>(`[data-goal-id="${CSS.escape(goalId)}"]`)?.focus()
			);
		}
	}

	/** Where the column lies over the list, Escape in it closes it, like a drawer. */
	onDetailEscape(): void {
		if (this.detailOverlays) this.closeGoalDetails();
	}

	/** Where the column lies over the list, a click on the uncovered part of the list closes the column. */
	onWorkspaceClick(event: MouseEvent): void {
		const pane = this.detailPane?.nativeElement;
		if (this.detailCoversList && pane && !pane.contains(event.target as Node)) {
			this.closeGoalDetails();
		}
	}

	/**
	 * The details deleted the objective, or changed one of its key results: the list reads again. A deletion closes
	 * the details only if they still show that objective.
	 */
	onGoalDetailsChanged({ change, goalId }: IGoalDetailsChange): void {
		if (change === 'deleted') {
			if (this.detailGoalId === goalId) this.detailGoalId = null;
			this.collapsedGoalIds.delete(goalId);
			this.objectiveCount = Math.max(0, this.objectiveCount - 1);
			this.toastrService.success('TOASTR.MESSAGE.OBJECTIVE_DELETED');
		}
		void this.load(true);
	}

	/** Edits the objective in the Goals page's dialog, from its details' Edit. */
	async editGoal(goal: IGoal): Promise<void> {
		if (!this.canEdit || this.busy) return;
		this.busy = true;
		try {
			const response = await firstValueFrom(
				this.dialogService.open(EditObjectiveComponent, {
					hasScroll: true,
					context: {
						data: goal,
						orgId: this.organizationId,
						orgName: this.organizationName,
						settings: this.settings
					},
					closeOnBackdropClick: false
				}).onClose
			);
			if (!response || this.destroyed) return;
			await this.goalService.update(goal.id, response);
			this.toastrService.success('TOASTR.MESSAGE.OBJECTIVE_UPDATED');
			void this.load(true);
		} catch (error) {
			this.errorHandlingService.handleError(error);
		} finally {
			this.busy = false;
		}
	}

	/**
	 * Opens a key result's details in the Goals page's dialog; a progress update, a task or a deletion filed there
	 * is read back into the list.
	 */
	async openKeyResultDetails(keyResult: IKeyResult): Promise<void> {
		const response = await firstValueFrom(
			this.dialogService.open(KeyResultDetailsComponent, {
				hasScroll: true,
				context: { keyResult },
				closeOnBackdropClick: false
			}).onClose
		);
		if (!response || this.destroyed) return;
		this.toastrService.success(
			response === 'deleted' ? 'TOASTR.MESSAGE.KEY_RESULT_DELETED' : 'TOASTR.MESSAGE.KEY_RESULT_UPDATED'
		);
		void this.load(true);
	}

	/** Enter on a key result's row itself opens its details; Enter on one of its buttons is the button's own. */
	onKeyResultRowEnter(event: Event, keyResult: IKeyResult): void {
		if (event.target === event.currentTarget) void this.openKeyResultDetails(keyResult);
	}

	isExpanded(goal: IGoal): boolean {
		return !this.collapsedGoalIds.has(goal.id);
	}

	/** The row's chevron: shows or hides the objective's key results. */
	toggleExpanded(goal: IGoal): void {
		if (this.collapsedGoalIds.has(goal.id)) {
			this.collapsedGoalIds.delete(goal.id);
		} else {
			this.collapsedGoalIds.add(goal.id);
		}
	}

	/** Enter on the row itself opens its details; Enter on one of its buttons is the button's own. */
	onGoalRowEnter(event: Event, goal: IGoal): void {
		if (event.target === event.currentTarget) this.openGoalDetails(goal);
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
			this.allGoals = items;
			// The open objective was deleted elsewhere: its details close rather than show a stale copy.
			if (this.detailGoalId && !items.some((goal) => goal.id === this.detailGoalId)) this.detailGoalId = null;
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
	 * Deletes the objective, once confirmed in the Goals page's dialog: the objective goes for good, with all of its
	 * key results, as on the Goals page.
	 */
	async deleteGoal(goal: IGoal): Promise<void> {
		if (!this.canEdit || this.busy) return;
		this.busy = true;
		try {
			if (!(await this.confirmDelete('GOALS_PAGE.DELETE_OBJECTIVE')) || this.destroyed) return;
			await this.goalService.delete(goal.id);
			this.collapsedGoalIds.delete(goal.id);
			if (this.detailGoalId === goal.id) this.detailGoalId = null;
			this.objectiveCount = Math.max(0, this.objectiveCount - 1);
			this.toastrService.success('TOASTR.MESSAGE.OBJECTIVE_DELETED');
			void this.load(true);
		} catch (error) {
			this.errorHandlingService.handleError(error);
		} finally {
			this.busy = false;
		}
	}

	/** Deletes one of the objective's key results, once confirmed in the Goals page's dialog. */
	async deleteKeyResult(keyResult: IKeyResult): Promise<void> {
		if (!this.canEdit || this.busy) return;
		this.busy = true;
		try {
			if (!(await this.confirmDelete('GOALS_PAGE.DELETE_KEY_RESULT')) || this.destroyed) return;
			await this.keyResultService.delete(keyResult.id);
			this.toastrService.success('TOASTR.MESSAGE.KEY_RESULT_DELETED');
			void this.load(true);
		} catch (error) {
			this.errorHandlingService.handleError(error);
		} finally {
			this.busy = false;
		}
	}

	/** Asks in the Goals page's delete dialog; whether the delete was confirmed. */
	private async confirmDelete(title: string): Promise<boolean> {
		const answer = await firstValueFrom(
			this.dialogService.open(GoalDeleteConfirmComponent, {
				context: {
					data: {
						title: this.translateService.instant(title),
						message: this.translateService.instant('GOALS_PAGE.ARE_YOU_SURE')
					}
				},
				closeOnBackdropClick: true
			}).onClose
		);
		return answer === 'yes';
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
