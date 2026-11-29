import { ChangeDetectionStrategy, Component, OnDestroy, OnInit } from '@angular/core';
import { UntypedFormBuilder, UntypedFormGroup, Validators } from '@angular/forms';
import { NbDialogRef } from '@nebular/theme';
import { Subject, takeUntil } from 'rxjs';
import {
	IGoalKPITemplate,
	IOrganization,
	KeyResultNumberUnitsEnum,
	KpiMetricEnum,
	KpiOperatorEnum
} from '@gauzy/contracts';
import { GoalTemplatesService, Store, ToastrService } from '@gauzy/ui-core/core';
import { defaultUnit, finishedUnitValidator, wholeNumberValidators } from '../goal-template-units';

@Component({
	selector: 'ga-edit-kpi-template',
	templateUrl: './edit-kpi-template.component.html',
	// The KPI dialog's own sheet: the two dialogs are the same form.
	styleUrls: ['../edit-kpi/edit-kpi.component.scss'],
	changeDetection: ChangeDetectionStrategy.Eager,
	standalone: false
})
export class EditKpiTemplateComponent implements OnInit, OnDestroy {
	/** The KPI template being edited; a new one is added when there is none. */
	kpiTemplate: IGoalKPITemplate;

	form: UntypedFormGroup;
	helper = '';
	saving = false;
	numberUnits: string[] = Object.values(KeyResultNumberUnitsEnum);
	readonly kpiMetricEnum = KpiMetricEnum;
	readonly kpiOperatorEnum = KpiOperatorEnum;

	private organization: IOrganization;
	private readonly destroy$ = new Subject<void>();

	constructor(
		private readonly fb: UntypedFormBuilder,
		private readonly dialogRef: NbDialogRef<EditKpiTemplateComponent>,
		private readonly goalTemplatesService: GoalTemplatesService,
		private readonly store: Store,
		private readonly toastrService: ToastrService
	) {}

	/** A percentage has one unit, so only the other two metrics ask for it. */
	get hasUnit(): boolean {
		const { type } = this.form.value;
		return type === KpiMetricEnum.NUMERICAL || type === KpiMetricEnum.CURRENCY;
	}

	ngOnInit(): void {
		this.organization = this.store.selectedOrganization;

		const template: Partial<IGoalKPITemplate> = this.kpiTemplate ?? {};
		const type = template.type ?? KpiMetricEnum.NUMERICAL;
		const unit = template.unit || defaultUnit(type, this.organization?.currency);
		if (type === KpiMetricEnum.NUMERICAL && !this.numberUnits.includes(unit)) {
			this.numberUnits.push(unit);
		}

		this.form = this.fb.group({
			name: [template.name ?? '', Validators.required],
			description: [template.description ?? ''],
			type: [type, Validators.required],
			unit: [unit, finishedUnitValidator],
			currentValue: [template.currentValue ?? 0, wholeNumberValidators],
			operator: [template.operator ?? KpiOperatorEnum.GREATER_THAN_EQUAL_TO, Validators.required],
			targetValue: [template.targetValue ?? 1, wholeNumberValidators]
		});

		this.form.controls['type'].valueChanges.pipe(takeUntil(this.destroy$)).subscribe((metric) => {
			this.form.controls['unit'].setValue(defaultUnit(metric, this.organization?.currency));
		});
	}

	async save(): Promise<void> {
		if (this.form.invalid || this.saving) {
			return;
		}
		this.saving = true;
		try {
			const { id: organizationId, tenantId } = this.organization;
			const input: Partial<IGoalKPITemplate> = { ...this.form.value, organizationId, tenantId };

			if (this.kpiTemplate) {
				await this.goalTemplatesService.updateGoalKpiTemplate(this.kpiTemplate.id, input);
				this.toastrService.success('TOASTR.MESSAGE.KPI_TEMPLATE_UPDATED', { name: input.name });
			} else {
				await this.goalTemplatesService.createGoalKpiTemplate(input);
				this.toastrService.success('TOASTR.MESSAGE.KPI_TEMPLATE_CREATED', { name: input.name });
			}
			this.close(true);
		} catch (error) {
			this.toastrService.danger(error);
		} finally {
			this.saving = false;
		}
	}

	/** @param saved Whether the list has to be read again. */
	close(saved: boolean): void {
		this.dialogRef.close(saved);
	}

	ngOnDestroy(): void {
		this.destroy$.next();
		this.destroy$.complete();
	}
}
