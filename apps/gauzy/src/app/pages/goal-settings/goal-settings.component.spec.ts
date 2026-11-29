import { of } from 'rxjs';
import { GoalSettingsComponent } from './goal-settings.component';

const ORGANIZATION = { id: 'org-1', tenantId: 'tenant-1' };

describe('GoalSettingsComponent', () => {
	const build = (selectedTab: string, overrides: Record<string, unknown> = {}) => {
		const component: any = Object.create(GoalSettingsComponent.prototype);
		Object.assign(component, {
			organization: ORGANIZATION,
			selectedTab,
			showArchived: false,
			generalSettingsForm: { value: { maxObjectives: 5 } },
			_generalSettingsSave: Promise.resolve(),
			_pendingGeneralSettingsSaves: 0,
			_refresh$: { next: jest.fn() },
			dialogService: { open: jest.fn(() => ({ onClose: of('yes') })) },
			toastrService: { success: jest.fn(), danger: jest.fn(), warning: jest.fn() },
			goalSettingService: {
				getAllGeneralSettings: jest.fn(async () => ({ items: [] })),
				createGeneralSettings: jest.fn(async () => ({})),
				updateGeneralSettings: jest.fn(async () => ({})),
				archiveKPI: jest.fn(async () => ({})),
				restoreKPI: jest.fn(async () => ({})),
				deleteKPI: jest.fn(async () => ({}))
			},
			goalTemplatesService: {
				archiveGoalKpiTemplate: jest.fn(async () => ({})),
				deleteGoalKpiTemplate: jest.fn(async () => ({})),
				deleteGoalTemplate: jest.fn(async () => ({})),
				getAllKeyResultTemplates: jest.fn(async () => ({ items: [] }))
			},
			goalService: { getAllGoals: jest.fn(async () => ({ items: [] })) },
			translateService: { instant: (key: string) => key },
			getTranslation: (key: string) => key,
			_loadTableData: jest.fn(async () => undefined),
			_reload: jest.fn(async () => undefined),
			...overrides
		});
		return component;
	};

	describe('general settings', () => {
		it('creates the settings of an organization that has none, once, however quick the next change', async () => {
			const component = build('general');
			const rows: any[] = [];
			component.goalSettingService.getAllGeneralSettings.mockImplementation(async () => ({ items: [...rows] }));
			component.goalSettingService.createGeneralSettings.mockImplementation(async (input: any) => {
				rows.push({ id: 'settings-1', ...input });
			});

			const first = component.saveGeneralSettings();
			component.generalSettingsForm = { value: { maxObjectives: 8 } };
			await Promise.all([first, component.saveGeneralSettings()]);

			expect(component.goalSettingService.createGeneralSettings.mock.calls).toEqual([
				[{ maxObjectives: 5, organizationId: 'org-1', tenantId: 'tenant-1' }]
			]);
			expect(component.goalSettingService.updateGeneralSettings.mock.calls).toEqual([
				['settings-1', { maxObjectives: 8 }]
			]);
			// Read back once, after the last save: an earlier read would put the first value back in the form.
			expect(component._loadTableData).toHaveBeenCalledTimes(1);
		});

		it('reports a refused save, and saves the next change', async () => {
			const component = build('general');
			component.goalSettingService.getAllGeneralSettings.mockResolvedValue({ items: [{ id: 'settings-1' }] });
			component.goalSettingService.updateGeneralSettings.mockRejectedValueOnce(new Error('no'));

			await component.saveGeneralSettings();
			expect(component.toastrService.danger).toHaveBeenCalledTimes(1);
			await component.saveGeneralSettings();
			expect(component.toastrService.success).toHaveBeenCalledTimes(1);
		});
	});

	describe('a KPI measured by key results', () => {
		const goals = { items: [{ name: 'Objective', keyResults: [{ kpiId: 'kpi-1' }] }, { name: 'Other' }] };
		const kpi = { id: 'kpi-1', name: 'Speed' };

		it('is neither archived nor deleted, and says by which objectives', async () => {
			const component = build('kpi', { selectedKPI: kpi });
			component.goalService.getAllGoals.mockResolvedValue(goals);

			await component.archive(kpi);
			await component.deleteKPI();

			expect(component.goalSettingService.archiveKPI).not.toHaveBeenCalled();
			expect(component.goalSettingService.deleteKPI).not.toHaveBeenCalled();
			expect(component.toastrService.warning).toHaveBeenCalledWith('TOASTR.MESSAGE.GOAL_SETTING_IN_USE', {
				name: 'Speed',
				users: 'Objective'
			});
			expect(component._reload).not.toHaveBeenCalled();
		});

		it('is archived once none measures it', async () => {
			const component = build('kpi');
			await component.archive(kpi);
			expect(component.goalSettingService.archiveKPI).toHaveBeenCalledWith('kpi-1');
			expect(component._reload).toHaveBeenCalledTimes(1);
		});
	});

	it('keeps a KPI template measured by a key result template, archived goal templates included', async () => {
		const component = build('kpi-template');
		component.goalTemplatesService.getAllKeyResultTemplates.mockResolvedValue({
			items: [
				{ name: 'KR 1', goal: { name: 'Template' } },
				{ name: 'KR 2', goal: { name: 'Template' } },
				{ name: 'KR of an archived template', goal: null }
			]
		});

		await component.deleteKpiTemplate({ id: 'kt-1', name: 'Speed' });

		expect(component.goalTemplatesService.deleteGoalKpiTemplate).not.toHaveBeenCalled();
		expect(component.toastrService.warning).toHaveBeenCalledWith('TOASTR.MESSAGE.GOAL_SETTING_IN_USE', {
			name: 'Speed',
			users: 'Template, KR of an archived template'
		});
	});

	it('reports a refused delete and leaves the list as it is', async () => {
		const component = build('template');
		component.goalTemplatesService.deleteGoalTemplate.mockRejectedValue(new Error('no'));

		await component.deleteTemplate({ id: 'template-1', name: 'Template' });

		expect(component.toastrService.danger).toHaveBeenCalledTimes(1);
		expect(component.toastrService.success).not.toHaveBeenCalled();
		expect(component._reload).not.toHaveBeenCalled();
	});

	it('restores an archived KPI', async () => {
		const component = build('kpi', { showArchived: true });
		await component.restore({ id: 'kpi-1', name: 'Speed' });
		expect(component.goalSettingService.restoreKPI).toHaveBeenCalledWith('kpi-1');
	});

	it('has no archive for time frames, whose API cannot list the archived ones', () => {
		expect(build('timeframe').hasArchive).toBe(false);
		expect(build('kpi').hasArchive).toBe(true);
		expect(build('template').hasArchive).toBe(true);
		expect(build('kpi-template').hasArchive).toBe(true);
	});
});
