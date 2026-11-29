import { Component, OnInit, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { UntypedFormGroup, UntypedFormBuilder } from '@angular/forms';
import { debounceTime, filter, firstValueFrom, Subject } from 'rxjs';
import { tap } from 'rxjs/operators';
import { TranslateService } from '@ngx-translate/core';
import { Cell, LocalDataSource } from 'angular2-smart-table';
import { NbDialogService } from '@nebular/theme';
import { UntilDestroy, untilDestroyed } from '@ngneat/until-destroy';
import { GoalSettingsService, Store, ToastrService } from '@gauzy/ui-core/core';
import { ComponentEnum, distinctUntilChange } from '@gauzy/ui-core/common';
import {
	AlertModalComponent,
	DateViewComponent,
	GoalTemplatesComponent,
	IRecordViewSection,
	PaginationFilterBaseComponent,
	StatusBadgeComponent,
	ValueWithUnitComponent
} from '@gauzy/ui-core/shared';
import { EditKpiComponent } from './edit-kpi/edit-kpi.component';
import {
	ComponentLayoutStyleEnum,
	GoalOwnershipEnum,
	IGoalGeneralSetting,
	IOrganization
} from '@gauzy/contracts';
import { EditTimeFrameComponent } from './edit-time-frame/edit-time-frame.component';
import { buildKpiViewSections, buildTimeFrameViewSections } from './goal-settings-record-view';

/** The settings an organization that has never saved any starts from. */
const DEFAULT_GENERAL_SETTINGS = {
	maxObjectives: 5,
	maxKeyResults: 5,
	employeeCanCreateObjective: true,
	canOwnObjectives: GoalOwnershipEnum.EMPLOYEES_AND_TEAMS,
	canOwnKeyResult: GoalOwnershipEnum.EMPLOYEES_AND_TEAMS,
	krTypeKPI: true,
	krTypeTask: true
};

@UntilDestroy({ checkProperties: true })
@Component({
    selector: 'ga-goal-settings',
    templateUrl: './goal-settings.component.html',
    styleUrls: ['./goal-settings.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class GoalSettingsComponent extends PaginationFilterBaseComponent implements OnInit, OnDestroy {
	smartTableData = new LocalDataSource();
	generalSettingsForm: UntypedFormGroup;
	smartTableSettings: object;
	selectedTimeFrame: any = null;
	selectedKPI: any = null;
	selectedTab: string;

	/*
	 * Read-only View: KPIs and Time Frames are both small records, so one
	 * right-side drawer serves the two tabs — the sections are rebuilt for the
	 * record's own tab each time one is opened.
	 */
	viewedRecord: any = null;
	viewHeading: string;
	/** The viewed KPI's / time frame's own full-width page, for the drawer's expand icon. */
	viewFullLink: string = null;
	viewSections: IRecordViewSection[] = [];

	selectedOrganizationId: string;
	viewComponentName: ComponentEnum;
	dataLayoutStyle = ComponentLayoutStyleEnum.TABLE;
	disableButton = true;
	goalTimeFrames: any[];
	goalGeneralSettings: IGoalGeneralSetting;
	goalOwnershipEnum = GoalOwnershipEnum;
	preDefinedTimeFrames = [];
	public organization: IOrganization;
	public loading: boolean;
	private _goalSettings$: Subject<any> = this.subject$;
	private _refresh$: Subject<any> = new Subject();
	/** The General tab's saves, one after the other: two at once would create the settings twice. */
	private _generalSettingsSave: Promise<void> = Promise.resolve();
	private _pendingGeneralSettingsSaves = 0;

	constructor(
		public readonly translateService: TranslateService,
		private readonly dialogService: NbDialogService,
		private readonly goalSettingService: GoalSettingsService,
		private readonly toastrService: ToastrService,
		private readonly store: Store,
		private readonly fb: UntypedFormBuilder
	) {
		super(translateService);
		this.setView();
	}

	ngOnInit() {
		this.generalSettingsForm = this.fb.group({
			maxObjectives: [],
			maxKeyResults: [],
			employeeCanCreateObjective: [true],
			canOwnObjectives: [],
			canOwnKeyResult: [],
			krTypeKPI: [true],
			krTypeTask: [true]
		});
		this._loadTableSettings(null);
		this._applyTranslationOnSmartTable();
		this.store.selectedOrganization$.pipe(untilDestroyed(this)).subscribe(async (organization) => {
			if (organization) {
				this.organization = organization;
				this.selectedOrganizationId = organization.id;
				if (this.selectedTab) {
					this._refresh$.next(true);
					await this._loadTableData(this.selectedTab);
				}
			}
		});
		this.pagination$
			.pipe(
				distinctUntilChange(),
				tap(() => this._goalSettings$.next(true)),
				untilDestroyed(this)
			)
			.subscribe();
		this._goalSettings$
			.pipe(
				debounceTime(100),
				filter(() => !!this.selectedTab),
				tap(async () => await this._loadTableData(this.selectedTab)),
				untilDestroyed(this)
			)
			.subscribe();
		this._refresh$
			.pipe(
				filter(() => this.dataLayoutStyle === ComponentLayoutStyleEnum.CARDS_GRID),
				tap(() => this.refreshPagination()),
				tap(() => (this.goalTimeFrames = [])),
				untilDestroyed(this)
			)
			.subscribe();
	}

	setView() {
		this.viewComponentName = ComponentEnum.GOAL_SETTINGS;
		this.store
			.componentLayout$(this.viewComponentName)
			.pipe(
				distinctUntilChange(),
				tap((componentLayout) => (this.dataLayoutStyle = componentLayout)),
				tap(() => this.refreshPagination()),
				filter((componentLayout) => componentLayout === ComponentLayoutStyleEnum.CARDS_GRID),
				tap(() => (this.goalTimeFrames = [])),
				tap(() => this._goalSettings$.next(true)),
				untilDestroyed(this)
			)
			.subscribe(() => {
				this.closeView();
				this.selectedKPI = null;
				this.selectedTimeFrame = null;
			});
	}

	/** Saves the General tab as it is now; an organization's first save creates its settings. */
	saveGeneralSettings(): Promise<void> {
		const { organization } = this;
		if (!organization) {
			return Promise.resolve();
		}
		const settings = this.generalSettingsForm.value;
		this._pendingGeneralSettingsSaves++;
		this._generalSettingsSave = this._generalSettingsSave.then(() =>
			this._saveGeneralSettings(organization, settings)
		);
		return this._generalSettingsSave;
	}

	private async _saveGeneralSettings(organization: IOrganization, settings: IGoalGeneralSetting): Promise<void> {
		try {
			const existing = await this._findGeneralSettings(organization);
			if (existing) {
				await this.goalSettingService.updateGeneralSettings(existing.id, settings);
			} else {
				const { id: organizationId, tenantId } = organization;
				await this.goalSettingService.createGeneralSettings({ ...settings, organizationId, tenantId });
			}
			this.toastrService.success('TOASTR.MESSAGE.GOAL_GENERAL_SETTING_UPDATED');
		} catch (error) {
			this.toastrService.danger(error);
		} finally {
			this._pendingGeneralSettingsSaves--;
		}
		// Read again what was saved, unless a later change is still on its way: the form holds it already.
		if (
			this._pendingGeneralSettingsSaves === 0 &&
			this.selectedTab === 'general' &&
			organization.id === this.organization?.id
		) {
			this._refresh$.next(true);
			await this._loadTableData(this.selectedTab);
		}
	}

	private async _findGeneralSettings(organization: IOrganization): Promise<IGoalGeneralSetting | undefined> {
		const { id, tenantId } = organization;
		const { items } = await this.goalSettingService.getAllGeneralSettings({ organization: { id }, tenantId });
		return items.pop();
	}

	tabChange(e) {
		this.selectedTab = e.tabId;
		this._loadTableSettings(e.tabId);
		this._loadTableData(e.tabId);
		this._refresh$.next(true);
		this.smartTableData.empty();
		// The drawer's record belongs to the tab being left — close it.
		this.closeView();
		this.selectedKPI = null;
		this.selectedTimeFrame = null;
	}

	selectRow({ isSelected, data }) {
		// Whatever the drawer is showing no longer matches the selection.
		this.closeView();
		this.selectedKPI = null;
		this.selectedTimeFrame = null;
		if (isSelected) {
			if (this.selectedTab === 'kpi') {
				this.selectedKPI = data;
			} else if (this.selectedTab === 'timeframe') {
				this.selectedTimeFrame = data;
			}
		}
		this.disableButton = !isSelected;
	}

	/**
	 * Opens the read-only View of the selected KPI or Time Frame in the
	 * right-side drawer.
	 *
	 * @param selectedItem - Row the action was invoked from, when it came from the grid.
	 */
	view(selectedItem?: any): void {
		if (selectedItem) {
			this.selectRow({ isSelected: true, data: selectedItem });
		}

		if (this.selectedTab === 'kpi') {
			const kpi = selectedItem ?? this.selectedKPI;
			if (!kpi) {
				return;
			}
			this.viewHeading = 'GOALS_PAGE.SETTINGS.KPI';
			this.viewSections = buildKpiViewSections(kpi, (key) => this.getTranslation(key));
			this.viewedRecord = kpi;
			this.viewFullLink = '/pages/goals/settings/kpi/' + kpi.id;
		} else if (this.selectedTab === 'timeframe') {
			const timeFrame = selectedItem ?? this.selectedTimeFrame;
			if (!timeFrame) {
				return;
			}
			this.viewHeading = 'GOALS_PAGE.SETTINGS.TIME_FRAME_PAGE_TITLE';
			this.viewSections = buildTimeFrameViewSections();
			this.viewedRecord = timeFrame;
			this.viewFullLink = '/pages/goals/settings/time-frame/' + timeFrame.id;
		}
	}

	closeView(): void {
		this.viewedRecord = null;
	}

	private async _loadTableData(tab) {
		this.loading = true;
		try {
			if (!this.organization) {
				return;
			}

			const { tenantId } = this.store.user;
			const { id: organizationId } = this.organization;
			const findObj = {
				organization: {
					id: organizationId
				},
				tenantId
			};
			const { activePage, itemsPerPage } = this.getPagination();
			this.smartTableData.setPaging(activePage, itemsPerPage, false);

			if (tab === 'kpi') {
				await this.goalSettingService.getAllKPI(findObj).then((res) => {
					this.smartTableData.load(res.items);
				});
			} else if (tab === 'timeframe') {
				await this.goalSettingService.getAllTimeFrames(findObj).then((res) => {
					if (!!res) {
						const mappedItems = [];
						res.items.map((item) => {
							item = Object.assign({}, item, {
								status: this.statusMapper(item.status)
							});
							mappedItems.push(item);
						});
						this.smartTableData.load(mappedItems);
					}
				});
			} else {
				this.goalGeneralSettings = await this._findGeneralSettings(this.organization);
				this.generalSettingsForm.patchValue({ ...DEFAULT_GENERAL_SETTINGS, ...this.goalGeneralSettings });
			}
			this._loadGridLayoutData();
			this.setPagination({
				...this.getPagination(),
				totalItems: this.smartTableData.count()
			});
		} catch (error) {
			console.error('Error while retrieving goal settings', error);
			this.toastrService.danger(error);
		} finally {
			this.loading = false;
		}
	}

	private async _loadGridLayoutData() {
		if (this.dataLayoutStyle === ComponentLayoutStyleEnum.CARDS_GRID) {
			this.goalTimeFrames.push(...(await this.smartTableData.getElements()));
		}
	}

	private _loadTableSettings(tab: string | null) {
		this.smartTableSettings = {
			actions: false,
			selectedRowIndex: -1,
			hideSubHeader: true,
			pager: {
				display: false
			}
		};
		if (tab === 'kpi') {
			this.smartTableSettings = {
				...this.smartTableSettings,
				noDataMessage: this.getTranslation('SM_TABLE.NO_DATA.KPI'),
				columns: {
					name: {
						title: this.getTranslation('SM_TABLE.NAME'),
						type: 'string'
					},
					currentValue: {
						title: this.getTranslation('SM_TABLE.CURRENT_VALUE'),
						type: 'custom',
						isFilterable: false,
						renderComponent: ValueWithUnitComponent,
						componentInitFunction: (instance: ValueWithUnitComponent, cell: Cell) => {
							instance.rowData = cell.getRow().getData();
							instance.value = cell.getValue();
						}
					},
					targetValue: {
						title: this.getTranslation('SM_TABLE.TARGET_VALUE'),
						type: 'custom',
						isFilterable: false,
						renderComponent: ValueWithUnitComponent,
						componentInitFunction: (instance: ValueWithUnitComponent, cell: Cell) => {
							instance.rowData = cell.getRow().getData();
							instance.value = cell.getValue();
						}
					},
					updatedAt: {
						title: this.getTranslation('SM_TABLE.LAST_UPDATED'),
						type: 'custom',
						isFilterable: false,
						renderComponent: DateViewComponent,
						componentInitFunction: (instance: DateViewComponent, cell: Cell) => {
							instance.rowData = cell.getRow().getData();
							instance.value = cell.getValue();
						}
					}
				}
			};
		} else if (tab === 'timeframe') {
			this.smartTableSettings = {
				...this.smartTableSettings,
				noDataMessage: this.getTranslation('SM_TABLE.NO_DATA.TIME_FRAME'),
				columns: {
					name: {
						title: this.getTranslation('SM_TABLE.NAME'),
						type: 'string',
						width: '50%'
					},
					startDate: {
						title: this.getTranslation('SM_TABLE.START_DATE'),
						type: 'custom',
						isFilterable: false,
						renderComponent: DateViewComponent,
						componentInitFunction: (instance: DateViewComponent, cell: Cell) => {
							instance.rowData = cell.getRow().getData();
							instance.value = cell.getValue();
						}
					},
					endDate: {
						title: this.getTranslation('SM_TABLE.END_DATE'),
						type: 'custom',
						isFilterable: false,
						renderComponent: DateViewComponent,
						componentInitFunction: (instance: DateViewComponent, cell: Cell) => {
							instance.rowData = cell.getRow().getData();
							instance.value = cell.getValue();
						}
					},
					status: {
						title: this.getTranslation('SM_TABLE.STATUS'),
						type: 'custom',
						width: '5%',
						isFilterable: false,
						renderComponent: StatusBadgeComponent,
						componentInitFunction: (instance: StatusBadgeComponent, cell: Cell) => {
							instance.value = cell.getRawValue();
						}
					}
				}
			};
		}
	}

	async editTimeFrame(source, selectedItem?: any) {
		const preDefinedTimeFrames = this.preDefinedTimeFrames.filter((timeFrame) => {
			return this.goalTimeFrames.findIndex((goalTimeFrame) => goalTimeFrame.name === timeFrame.name) === -1;
		});
		if (source === 'add') {
			this.selectedTimeFrame = null;
		} else {
			if (selectedItem) {
				this.selectRow({
					isSelected: true,
					data: selectedItem
				});
			}
		}
		const dialog = this.dialogService.open(EditTimeFrameComponent, {
			context: {
				timeFrame: this.selectedTimeFrame,
				type: source,
				preDefinedTimeFrames: preDefinedTimeFrames
			},
			closeOnBackdropClick: false
		});

		const response = await firstValueFrom(dialog.onClose);
		this.clearItem();
		if (!!response) {
			this._loadTableSettings('timeframe');
			this._refresh$.next(true);
			await this._loadTableData('timeframe');
		}
	}

	async editKPI(source, selectedItem?: any) {
		if (source === 'add') {
			this.selectedKPI = null;
		} else {
			if (selectedItem) {
				this.selectRow({
					isSelected: true,
					data: selectedItem
				});
			}
		}
		const kpiDialog = this.dialogService.open(EditKpiComponent, {
			context: {
				selectedKPI: this.selectedKPI,
				type: source
			},
			closeOnBackdropClick: false
		});
		const response = await firstValueFrom(kpiDialog.onClose);
		this.clearItem();
		if (!!response) {
			this._refresh$.next(true);
			this._loadTableSettings('kpi');
			await this._loadTableData('kpi');
		}
	}

	async deleteTimeFrame(selectedItem?: any) {
		if (selectedItem) {
			this.selectRow({
				isSelected: true,
				data: selectedItem
			});
		}
		const dialog = this.dialogService.open(AlertModalComponent, {
			context: {
				data: {
					title: this.translateService.instant('GOALS_PAGE.SETTINGS.DELETE_TIME_FRAME_TITLE'),
					message: this.translateService.instant('GOALS_PAGE.SETTINGS.DELETE_TIME_FRAME_CONFIRMATION'),
					status: 'danger'
				}
			},
			closeOnBackdropClick: false
		});
		const response = await firstValueFrom(dialog.onClose);
		if (!!response) {
			if (response === 'yes') {
				await this.goalSettingService.deleteTimeFrame(this.selectedTimeFrame.id).then(async (res) => {
					if (res) {
						this.toastrService.success('TOASTR.MESSAGE.TIME_FRAME_DELETED', {
							name: this.selectedTimeFrame.name
						});
						this.clearItem();
						this._refresh$.next(true);
						this._loadTableSettings('timeframe');
						await this._loadTableData('timeframe');
					}
				});
			}
		}
	}

	async deleteKPI(selectedItem?: any) {
		if (selectedItem) {
			this.selectRow({
				isSelected: true,
				data: selectedItem
			});
		}
		const dialog = this.dialogService.open(AlertModalComponent, {
			context: {
				data: {
					title: this.translateService.instant('GOALS_PAGE.SETTINGS.DELETE_KPI_TITLE'),
					message: this.translateService.instant('GOALS_PAGE.SETTINGS.DELETE_KPI_CONFIRMATION'),
					status: 'danger'
				}
			},
			closeOnBackdropClick: false
		});
		const response = await firstValueFrom(dialog.onClose);
		if (!!response) {
			if (response === 'yes') {
				await this.goalSettingService.deleteKPI(this.selectedKPI.id).then(async (res) => {
					if (res) {
						this.toastrService.success('TOASTR.MESSAGE.KPI_DELETED');
						this.clearItem();
						this._refresh$.next(true);
						this._loadTableSettings('kpi');
						await this._loadTableData('kpi');
					}
				});
			}
		}
	}

	private _applyTranslationOnSmartTable() {
		this.translateService.onLangChange.pipe(untilDestroyed(this)).subscribe(() => {
			this._loadTableSettings(null);
		});
	}

	ngOnDestroy() {}

	async addTemplate() {
		const goalTemplateDialog = this.dialogService.open(GoalTemplatesComponent);
		await firstValueFrom(goalTemplateDialog.onClose);
	}

	/*
	 * After add/edit/delete refresh selected row
	 */
	cancel(): void {
		this.selectRow({
			isSelected: false,
			data: null
		});
	}

	/*
	 * Clear selected item
	 */
	clearItem() {
		// The list is about to be reloaded, so whatever the drawer is showing is
		// about to go stale — close it rather than leave a detached record open.
		this.closeView();
		this.selectRow({
			isSelected: false,
			data: null
		});
	}

	/**
	 *
	 * @param value
	 * @returns
	 */
	private statusMapper = (value: string): { text: string; class: string } => {
		const badgeClass = value === 'Active' ? 'success' : 'danger';
		const translatedText =
			value === 'Active'
				? this.getTranslation('PIPELINES_PAGE.ACTIVE')
				: this.getTranslation('PIPELINES_PAGE.INACTIVE');

		return {
			text: translatedText,
			class: badgeClass
		};
	};
}
