import { IKeyResultTemplate, KeyResultTypeEnum } from '@gauzy/contracts';

/** A key result of the goal template dialog's form. */
export type KeyResultTemplateForm = Pick<
	IKeyResultTemplate,
	'name' | 'type' | 'unit' | 'initialValue' | 'targetValue' | 'deadline' | 'kpiId'
>;

/**
 * The key result template to save, from the dialog's form.
 *
 * Only a KPI key result keeps its KPI, only a number or an amount keeps its unit, and one that is either done or not
 * goes from 0 to 1 — whatever the form held before its type was changed.
 */
export function buildKeyResultTemplate(form: KeyResultTemplateForm): KeyResultTemplateForm {
	const { name, type, unit, initialValue, targetValue, deadline, kpiId } = form;
	const isKpi = type === KeyResultTypeEnum.KPI;
	const hasUnit = type === KeyResultTypeEnum.NUMERICAL || type === KeyResultTypeEnum.CURRENCY;
	const hasValues = isKpi || hasUnit;

	return {
		name,
		type,
		unit: hasUnit ? unit : null,
		initialValue: hasValues ? initialValue : 0,
		targetValue: hasValues ? targetValue : 1,
		deadline,
		kpiId: isKpi ? kpiId : null
	};
}

/** The key results in the order they were added; the API states none. */
export function inCreationOrder(keyResults: IKeyResultTemplate[] = []): IKeyResultTemplate[] {
	return [...keyResults].sort(
		(a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime()
	);
}
