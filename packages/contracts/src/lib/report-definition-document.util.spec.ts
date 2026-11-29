import {
	IReportDefinitionDocument,
	REPORT_DEFINITION_DOCUMENT_VERSION,
	ReportAggregate,
	ReportChartKind,
	ReportComparisonDisplay,
	ReportComparisonKind,
	ReportDateGrain,
	ReportDocumentProblemCode,
	ReportFilterMatch,
	ReportFilterOperator,
	ReportFormattingOperator,
	ReportFormattingStyle,
	ReportParameterKind,
	ReportRelativeDirection,
	ReportSortDirection,
	ReportTopNDirection,
	ReportViewerReference
} from './report-builder.model';
import { validateReportDefinitionDocument } from './report-definition-document.util';

/** "Pipeline by owner": deals grouped by owner and pivoted by stage, as a stacked bar chart. */
function pipelineByOwner(): IReportDefinitionDocument {
	return {
		schemaVersion: REPORT_DEFINITION_DOCUMENT_VERSION,
		datasetKey: 'sales.deals',
		prompts: [{ key: 'period', kind: ReportParameterKind.DATE_RANGE, required: true, labels: { en: 'Period' } }],
		filters: {
			match: ReportFilterMatch.ALL,
			conditions: [
				{ field: 'closeDate', operator: ReportFilterOperator.BETWEEN, prompt: 'period' },
				{ field: 'ownerId', operator: ReportFilterOperator.IN, reference: ReportViewerReference.MY_TEAMS },
				{
					match: ReportFilterMatch.ANY,
					negate: true,
					conditions: [
						{ field: 'stage', operator: ReportFilterOperator.IN, value: ['LOST', 'ON_HOLD'] },
						{ field: 'cf.region', operator: ReportFilterOperator.IS_EMPTY }
					]
				}
			]
		},
		columns: [
			{ key: 'owner', field: 'ownerName', labels: { en: 'Owner', fr: 'Owner (fr)' } },
			{ key: 'stage', field: 'stage' },
			{ key: 'region', field: 'cf.region' },
			{ key: 'value', measure: 'value_sum' },
			{ key: 'margin', formula: 'margin' }
		],
		measures: [{ key: 'value_sum', aggregate: ReportAggregate.SUM, field: 'value' }],
		formulas: [{ key: 'margin', expression: 'value * 0.2' }],
		grouping: { dimensions: [{ dimension: 'owner' }], subtotals: true, grandTotal: true },
		pivot: { rows: [{ dimension: 'owner' }], columns: [{ dimension: 'stage' }], values: ['value'] },
		sort: [{ column: 'value', direction: ReportSortDirection.DESC }],
		limit: 500,
		topN: { column: 'value', count: 10, direction: ReportTopNDirection.TOP },
		comparison: {
			kind: ReportComparisonKind.PREVIOUS_YEAR,
			dimension: 'closeDate',
			display: [ReportComparisonDisplay.DIFFERENCE, ReportComparisonDisplay.PERCENT]
		},
		formatting: [
			{
				column: 'value',
				operator: ReportFormattingOperator.ABOVE,
				value: 10000,
				style: ReportFormattingStyle.POSITIVE
			}
		],
		chart: { kind: ReportChartKind.STACKED, category: 'owner', series: ['value'], stackBy: 'stage' }
	};
}

/** The document with some of its members replaced, as a client might send it. */
function withMembers(members: Record<string, unknown>): unknown {
	return { ...pipelineByOwner(), ...members };
}

/** Only the problem paths and codes, in order. */
function problemsOf(document: unknown): string[] {
	return validateReportDefinitionDocument(document).map((problem) => `${problem.path} ${problem.code}`);
}

describe('validateReportDefinitionDocument', () => {
	it('accepts a complete, well formed document', () => {
		expect(validateReportDefinitionDocument(pipelineByOwner())).toEqual([]);
	});

	it('accepts the smallest document: a version, a dataset and one column', () => {
		const smallest = {
			schemaVersion: 1,
			datasetKey: 'time.activity',
			columns: [{ key: 'hours', measure: 'duration' }]
		};
		expect(validateReportDefinitionDocument(smallest)).toEqual([]);
	});

	it('refuses what is not an object', () => {
		expect(problemsOf(null)).toEqual([' INVALID_TYPE']);
		expect(problemsOf([])).toEqual([' INVALID_TYPE']);
		expect(problemsOf('{"schemaVersion":1}')).toEqual([' INVALID_TYPE']);
	});

	it('names every missing required member', () => {
		expect(problemsOf({})).toEqual(['schemaVersion REQUIRED', 'datasetKey REQUIRED', 'columns REQUIRED']);
		expect(problemsOf(withMembers({ columns: [] }))).toContain('columns REQUIRED');
		expect(problemsOf(withMembers({ datasetKey: '  ' }))).toContain('datasetKey REQUIRED');
	});

	it('stops at a document written by a later release', () => {
		const later = { schemaVersion: REPORT_DEFINITION_DOCUMENT_VERSION + 1, columns: 'whatever comes next' };
		expect(problemsOf(later)).toEqual(['schemaVersion UNSUPPORTED_VERSION']);
	});

	it('refuses a version that is not a positive whole number', () => {
		expect(problemsOf(withMembers({ schemaVersion: '1' }))).toEqual(['schemaVersion INVALID_TYPE']);
		expect(problemsOf(withMembers({ schemaVersion: 0 }))).toEqual(['schemaVersion INVALID_TYPE']);
	});

	it('refuses a key longer than a key column holds', () => {
		expect(problemsOf(withMembers({ datasetKey: 'a'.repeat(97) }))).toEqual(['datasetKey OUT_OF_RANGE']);
		expect(problemsOf(withMembers({ datasetKey: 'a'.repeat(96) }))).toEqual([]);
	});

	it('refuses two columns, prompts, measures or formulas with one key', () => {
		const document = withMembers({
			prompts: [
				{ key: 'period', kind: ReportParameterKind.DATE_RANGE },
				{ key: 'period', kind: ReportParameterKind.TEXT }
			],
			measures: [
				{ key: 'value_sum', aggregate: ReportAggregate.SUM, field: 'value' },
				{ key: 'value_sum', aggregate: ReportAggregate.COUNT }
			],
			formulas: [
				{ key: 'margin', expression: 'value * 0.2' },
				{ key: 'margin', expression: 'value * 0.3' }
			],
			columns: [
				{ key: 'value', measure: 'value_sum' },
				{ key: 'value', field: 'value' },
				{ key: 'margin', formula: 'margin' },
				{ key: 'owner', field: 'ownerName' },
				{ key: 'stage', field: 'stage' }
			]
		});
		expect(problemsOf(document)).toEqual([
			'prompts.1.key DUPLICATE_KEY',
			'formulas.1.key DUPLICATE_KEY',
			'measures.1.key DUPLICATE_KEY',
			'columns.1.key DUPLICATE_KEY'
		]);
	});

	it('wants exactly one source per column', () => {
		const columns = [
			{ key: 'owner', field: 'ownerName' },
			{ key: 'stage', field: 'stage', measure: 'value_sum' },
			{ key: 'value', labels: { en: 'Value' } },
			{ key: 'margin', formula: 'unknown' }
		];
		expect(problemsOf(withMembers({ columns }))).toEqual([
			'columns.1 CONFLICT',
			'columns.2 CONFLICT',
			'columns.3.formula UNKNOWN_REFERENCE'
		]);
	});

	it('refuses labels that are not texts per language', () => {
		const columns = [...pipelineByOwner().columns, { key: 'count', measure: 'count', labels: { en: 3 } }];
		expect(problemsOf(withMembers({ columns }))).toEqual(['columns.5.labels INVALID_TYPE']);
	});

	it('checks the measures a document defines for itself', () => {
		const measures = [
			{ key: 'win_rate', aggregate: ReportAggregate.RATIO, numerator: 'won_count' },
			{ key: 'weighted', aggregate: ReportAggregate.FORMULA },
			{ key: 'median', aggregate: 'MEDIAN' }
		];
		expect(problemsOf(withMembers({ measures }))).toEqual([
			'measures.0.denominator REQUIRED',
			'measures.1.expression REQUIRED',
			'measures.2.aggregate UNKNOWN_VALUE'
		]);
	});

	it('asks a list prompt for its values and a reference prompt for its record type', () => {
		const prompts = [
			{ key: 'period', kind: ReportParameterKind.DATE_RANGE, presets: ['THIS_MONTH', 'NEXT_CENTURY'] },
			{ key: 'stage', kind: ReportParameterKind.LIST },
			{ key: 'customer', kind: ReportParameterKind.REFERENCE },
			{ key: 'flag', kind: 'SLIDER' }
		];
		expect(problemsOf(withMembers({ prompts }))).toEqual([
			'prompts.0.presets.1 UNKNOWN_VALUE',
			'prompts.1.values REQUIRED',
			'prompts.2.recordType REQUIRED',
			'prompts.3.kind UNKNOWN_VALUE'
		]);
	});

	describe('filters', () => {
		function problemsOfConditions(conditions: unknown[]): string[] {
			return problemsOf(withMembers({ filters: { match: ReportFilterMatch.ALL, conditions } }));
		}

		it('wants a known match and a list of conditions', () => {
			expect(problemsOf(withMembers({ filters: { match: 'SOME', conditions: [] } }))).toEqual([
				'filters.match UNKNOWN_VALUE'
			]);
			expect(problemsOf(withMembers({ filters: { match: ReportFilterMatch.ALL } }))).toEqual([
				'filters.conditions REQUIRED'
			]);
		});

		it('wants exactly one operand, and none for the emptiness operators', () => {
			expect(
				problemsOfConditions([
					{ field: 'stage', operator: ReportFilterOperator.EQ },
					{ field: 'stage', operator: ReportFilterOperator.EQ, value: 'WON', prompt: 'period' },
					{ field: 'stage', operator: ReportFilterOperator.IS_EMPTY, value: 'WON' },
					{ field: 'stage', operator: ReportFilterOperator.IS_NOT_EMPTY }
				])
			).toEqual([
				'filters.conditions.0.value REQUIRED',
				'filters.conditions.1 CONFLICT',
				'filters.conditions.2 CONFLICT'
			]);
		});

		it('wants a list for IN and two bounds for BETWEEN', () => {
			expect(
				problemsOfConditions([
					{ field: 'stage', operator: ReportFilterOperator.IN, value: 'WON' },
					{ field: 'value', operator: ReportFilterOperator.BETWEEN, value: [1, 2, 3] },
					{ field: 'value', operator: ReportFilterOperator.BETWEEN, value: [1000, 5000] },
					{ field: 'value', operator: ReportFilterOperator.GT, value: [1000] },
					{ field: 'stage', operator: ReportFilterOperator.NOT_IN, value: ['LOST', { id: 1 }] }
				])
			).toEqual([
				'filters.conditions.0.value INVALID_TYPE',
				'filters.conditions.1.value OUT_OF_RANGE',
				'filters.conditions.3.value INVALID_TYPE',
				'filters.conditions.4.value INVALID_TYPE'
			]);
		});

		it('wants a window for RELATIVE, and a window only for RELATIVE', () => {
			const lastThirtyDays = { unit: ReportDateGrain.DAY, amount: 30, direction: ReportRelativeDirection.PAST };
			expect(
				problemsOfConditions([
					{ field: 'closeDate', operator: ReportFilterOperator.RELATIVE, relative: lastThirtyDays },
					{
						field: 'closeDate',
						operator: ReportFilterOperator.RELATIVE,
						relative: { unit: ReportDateGrain.MONTH, direction: ReportRelativeDirection.CURRENT }
					},
					{ field: 'closeDate', operator: ReportFilterOperator.RELATIVE },
					{ field: 'closeDate', operator: ReportFilterOperator.EQ, relative: lastThirtyDays },
					{
						field: 'closeDate',
						operator: ReportFilterOperator.RELATIVE,
						relative: { unit: ReportDateGrain.WEEK, direction: ReportRelativeDirection.NEXT }
					}
				])
			).toEqual([
				'filters.conditions.2.relative REQUIRED',
				'filters.conditions.3 CONFLICT',
				'filters.conditions.4.relative.amount REQUIRED'
			]);
		});

		it('refuses a prompt the document does not define, and an unknown operator or reference', () => {
			expect(
				problemsOfConditions([
					{ field: 'closeDate', operator: ReportFilterOperator.BETWEEN, prompt: 'quarter' },
					{ field: 'ownerId', operator: 'NEAR', value: 'x' },
					{ field: 'ownerId', operator: ReportFilterOperator.EQ, reference: 'MY_MANAGER' },
					{ operator: ReportFilterOperator.EQ, value: 'x' }
				])
			).toEqual([
				'filters.conditions.0.prompt UNKNOWN_REFERENCE',
				'filters.conditions.1.operator UNKNOWN_VALUE',
				'filters.conditions.2.reference UNKNOWN_VALUE',
				'filters.conditions.3.field REQUIRED'
			]);
		});

		it('refuses groups nested deeper than three levels', () => {
			const condition = { field: 'stage', operator: ReportFilterOperator.EQ, value: 'WON' };
			const nest = (depth: number): unknown => {
				if (depth === 0) {
					return condition;
				}
				return { match: ReportFilterMatch.ANY, conditions: [nest(depth - 1)] };
			};
			expect(problemsOfConditions([nest(3)])).toEqual([]);
			expect(problemsOfConditions([nest(4)])).toEqual([
				'filters.conditions.0.conditions.0.conditions.0.conditions.0 OUT_OF_RANGE'
			]);
		});
	});

	it('caps grouping at three levels and a pivot at two row and one column dimensions', () => {
		const dimension = { dimension: 'owner' };
		const document = withMembers({
			grouping: { dimensions: [dimension, dimension, dimension, dimension] },
			pivot: { rows: [dimension, dimension, dimension], columns: [dimension, dimension], values: ['value'] }
		});
		expect(problemsOf(document)).toEqual([
			'grouping.dimensions OUT_OF_RANGE',
			'pivot.rows OUT_OF_RANGE',
			'pivot.columns OUT_OF_RANGE'
		]);
	});

	it('wants a pivot to have values that are columns of the document', () => {
		const pivot = {
			rows: [{ dimension: 'owner', grain: 'FORTNIGHT' }],
			columns: [{ dimension: 'stage' }],
			values: ['revenue']
		};
		expect(problemsOf(withMembers({ pivot }))).toEqual([
			'pivot.rows.0.grain UNKNOWN_VALUE',
			'pivot.values.0 UNKNOWN_REFERENCE'
		]);
		expect(problemsOf(withMembers({ pivot: { rows: [], columns: [{ dimension: 'stage' }], values: [] } }))).toEqual(
			['pivot.rows REQUIRED', 'pivot.values REQUIRED']
		);
	});

	it('refuses a sort, a top N, a formatting rule or a chart naming a column the document does not hold', () => {
		const document = withMembers({
			sort: [{ column: 'revenue', direction: ReportSortDirection.ASC }],
			topN: { column: 'revenue', count: 10, direction: ReportTopNDirection.BOTTOM },
			formatting: [
				{
					column: 'revenue',
					operator: ReportFormattingOperator.BELOW,
					value: 0,
					style: ReportFormattingStyle.NEGATIVE
				}
			],
			chart: { kind: ReportChartKind.LINE, category: 'month', series: ['revenue'] }
		});
		expect(problemsOf(document)).toEqual([
			'sort.0.column UNKNOWN_REFERENCE',
			'topN.column UNKNOWN_REFERENCE',
			'formatting.0.column UNKNOWN_REFERENCE',
			'chart.category UNKNOWN_REFERENCE',
			'chart.series.0 UNKNOWN_REFERENCE'
		]);
	});

	it('checks the operand of each formatting rule', () => {
		const formatting = [
			{
				column: 'value',
				operator: ReportFormattingOperator.BETWEEN,
				value: [1, 2, 3],
				style: ReportFormattingStyle.WARNING
			},
			{ column: 'value', operator: ReportFormattingOperator.TOP_N, style: ReportFormattingStyle.POSITIVE },
			{
				column: 'value',
				operator: ReportFormattingOperator.ABOVE,
				value: 'high',
				style: ReportFormattingStyle.POSITIVE
			},
			{ column: 'value', operator: ReportFormattingOperator.ABOVE, value: 5, style: 'GLOWING' }
		];
		expect(problemsOf(withMembers({ formatting }))).toEqual([
			'formatting.0.value OUT_OF_RANGE',
			'formatting.1.count REQUIRED',
			'formatting.2.value INVALID_TYPE',
			'formatting.3.style UNKNOWN_VALUE'
		]);
	});

	it('wants a fixed range for a fixed range comparison, and something to display', () => {
		const comparison = { kind: ReportComparisonKind.FIXED_RANGE, dimension: 'closeDate', display: [] };
		expect(problemsOf(withMembers({ comparison }))).toEqual([
			'comparison.range REQUIRED',
			'comparison.display REQUIRED'
		]);
	});

	it('refuses a limit above the export cap and a count that is not a positive whole number', () => {
		expect(problemsOf(withMembers({ limit: 1_000_001 }))).toEqual(['limit OUT_OF_RANGE']);
		expect(problemsOf(withMembers({ limit: 2.5 }))).toEqual(['limit INVALID_TYPE']);
		expect(
			problemsOf(withMembers({ topN: { column: 'value', count: 0, direction: ReportTopNDirection.TOP } }))
		).toEqual(['topN.count INVALID_TYPE']);
	});

	it('checks the time axis of a time chart', () => {
		const chart = { kind: ReportChartKind.COLUMN, series: ['value'], time: { grain: 'DECADE', lastPeriods: -2 } };
		expect(problemsOf(withMembers({ chart }))).toEqual([
			'chart.time.grain UNKNOWN_VALUE',
			'chart.time.lastPeriods INVALID_TYPE'
		]);
	});

	it('does not read the dataset: an unknown field or dataset measure passes the shape check', () => {
		const columns = [
			{ key: 'anything', field: 'noSuchField' },
			{ key: 'figure', measure: 'noSuchMeasure' }
		];
		const document = { schemaVersion: 1, datasetKey: 'no.such.dataset', columns };
		expect(validateReportDefinitionDocument(document)).toEqual([]);
	});

	it('leaves the document it checks unchanged', () => {
		const document = pipelineByOwner();
		const before = JSON.stringify(document);
		validateReportDefinitionDocument(document);
		expect(JSON.stringify(document)).toBe(before);
	});

	it('reads a code for every problem it reports', () => {
		const codes = validateReportDefinitionDocument({}).map((problem) => problem.code);
		expect(codes.every((code) => Object.values(ReportDocumentProblemCode).includes(code))).toBe(true);
	});
});
