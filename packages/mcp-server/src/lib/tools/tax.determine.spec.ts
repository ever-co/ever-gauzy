/**
 * `tax_determine` answers from the tax routes an installation serves today: the regime from `/tax-regimes/resolve`,
 * the rates from `/tax-rates/resolve` and, for an amount, the tax of one line from `/tax-rates/calculate`. It needs
 * no route of the tax engine (no tax document, trace or test bench), so it answers on an installation whose database
 * holds none of their tables.
 *
 * Env for mcp-server module load is set in `src/test-setup.ts`.
 */
import { z } from 'zod';
import { apiClient } from '../common/api-client';
import { registerTaxTools } from './tax';
import { TOOL_HINTS } from './tool-hints';
import { declaredToolMetadata } from './tool-metadata';

const CATEGORY = '00000000-0000-4000-8000-000000000301';
const REGIME = '00000000-0000-4000-8000-000000000311';
const RATE = '00000000-0000-4000-8000-000000000321';

type ToolCallback = (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text: string }> }>;
type RegisteredTool = {
	inputSchema: z.ZodType<Record<string, unknown>>;
	annotations: unknown;
	callback: ToolCallback;
};
type RegisterConfig = { inputSchema: RegisteredTool['inputSchema']; annotations: unknown };

/** The tax tools as the server registers them. */
function registeredTaxTools(): Map<string, RegisteredTool> {
	const tools = new Map<string, RegisteredTool>();
	const server = {
		registerTool: (tool: string, config: RegisterConfig, callback: ToolCallback) =>
			tools.set(tool, { inputSchema: config.inputSchema, annotations: config.annotations, callback })
	};
	registerTaxTools(server as never);
	return tools;
}

/** Calls `tax_determine` with the arguments its schema parses them to, as the server does, and reads its answer. */
async function determine(args: Record<string, unknown>) {
	const tool = registeredTaxTools().get('tax_determine') as RegisteredTool;
	const result = await tool.callback(tool.inputSchema.parse(args));
	return JSON.parse(result.content[0].text);
}

const DOMESTIC_REGIME = { taxRegimeId: REGIME, code: 'DOMESTIC', name: 'Domestic', priority: 0, matchLevel: 'COUNTRY' };

const STANDARD_RATE = {
	taxRateId: RATE,
	taxCategoryId: CATEGORY,
	code: 'DE-VAT',
	name: 'VAT 19%',
	rate: '0.190000',
	isCompound: false,
	isInclusive: false,
	priority: 0,
	amountType: 'PERCENT',
	direction: 'SALE',
	parts: [],
	matchLevel: 'COUNTRY',
	isWinner: true
};

const CALCULATION = {
	currency: 'EUR',
	netTotal: '100.000000',
	taxTotal: '19.000000',
	grossTotal: '119.000000',
	lines: [
		{
			taxCategoryId: CATEGORY,
			taxRegimeId: REGIME,
			currency: 'EUR',
			netAmount: '100.000000',
			taxAmount: '19.000000',
			grossAmount: '119.000000',
			taxLines: []
		}
	]
};

/** The routes of an installation without the tax engine: the three tax routes answer, every other path is a 404. */
const ROUTES_OF_TODAY: Readonly<Record<string, unknown>> = {
	'/api/tax-regimes/resolve': DOMESTIC_REGIME,
	'/api/tax-rates/resolve': [STANDARD_RATE],
	'/api/tax-rates/calculate': CALCULATION
};

const notFound = (request: string) => Object.assign(new Error(`Cannot ${request}`), { response: { status: 404 } });

function answerAsToday(path: string): Promise<unknown> {
	const served = Object.prototype.hasOwnProperty.call(ROUTES_OF_TODAY, path);
	if (served) {
		return Promise.resolve(ROUTES_OF_TODAY[path]);
	}
	return Promise.reject(notFound(`POST ${path}`));
}

/** Answers the routes of today; any other request method answers 404. */
function serveRoutesOfToday() {
	const others = (['get', 'put', 'patch', 'delete'] as const).map((method) =>
		jest.spyOn(apiClient, method).mockRejectedValue(notFound(method.toUpperCase()))
	);
	const post = jest.spyOn(apiClient, 'post').mockImplementation((path: string) => answerAsToday(path) as never);
	return { post, others };
}

const MARIE_IN_BERLIN = {
	taxCategoryId: CATEGORY,
	partyTaxRegistrationPresent: true,
	documentDirection: 'SALE',
	countryCode: 'DE',
	postalCode: '10115',
	regionTaxInclusive: false
};

describe('tax_determine', () => {
	afterEach(() => jest.restoreAllMocks());

	it('answers the regime, the rates and the tax of an amount, with no tax engine route or table present', async () => {
		const { post, others } = serveRoutesOfToday();

		const answer = await determine({ ...MARIE_IN_BERLIN, amount: '100.00', currency: 'EUR' });

		expect(answer).toEqual({ regime: DOMESTIC_REGIME, rates: [STANDARD_RATE], calculation: CALCULATION });
		expect(post.mock.calls.map(([path]) => path)).toEqual([
			'/api/tax-regimes/resolve',
			'/api/tax-rates/resolve',
			'/api/tax-rates/calculate'
		]);
		expect(others.every((method) => method.mock.calls.length === 0)).toBe(true);
	});

	it('sends each route only the members its request reads, the amount as one line of the category', async () => {
		const { post } = serveRoutesOfToday();

		await determine({ ...MARIE_IN_BERLIN, amount: '100.00', quantity: '2', currency: 'EUR' });

		expect(post).toHaveBeenNthCalledWith(1, '/api/tax-regimes/resolve', {
			partyTaxRegistrationPresent: true,
			countryCode: 'DE',
			postalCode: '10115'
		});
		expect(post).toHaveBeenNthCalledWith(2, '/api/tax-rates/resolve', MARIE_IN_BERLIN);
		expect(post).toHaveBeenNthCalledWith(3, '/api/tax-rates/calculate', {
			partyTaxRegistrationPresent: true,
			documentDirection: 'SALE',
			countryCode: 'DE',
			postalCode: '10115',
			regionTaxInclusive: false,
			currency: 'EUR',
			lines: [{ taxCategoryId: CATEGORY, amount: '100.00', quantity: '2' }]
		});
	});

	it('answers no regime when none matches, and no calculation without an amount', async () => {
		const post = jest.spyOn(apiClient, 'post').mockImplementation((path: string) => {
			if (path === '/api/tax-regimes/resolve') {
				return Promise.resolve('') as never;
			}
			return answerAsToday(path) as never;
		});

		const answer = await determine({ countryCode: 'DE' });

		expect(answer).toEqual({ regime: null, rates: [STANDARD_RATE], calculation: null });
		expect(post).toHaveBeenCalledTimes(2);
	});

	it('refuses an amount without its currency before calling any route', async () => {
		const { post } = serveRoutesOfToday();

		await expect(determine({ ...MARIE_IN_BERLIN, amount: '100.00' })).rejects.toThrow(
			'Give the currency of the amount, for example EUR. Nothing was determined.'
		);
		expect(post).not.toHaveBeenCalled();
	});

	it('names the route that refused and its reason, and calls no route after it', async () => {
		const post = jest.spyOn(apiClient, 'post').mockImplementation((path: string) => {
			if (path === '/api/tax-rates/resolve') {
				return Promise.reject(new Error('No tax rate matches DE for the tax category "STANDARD".')) as never;
			}
			return answerAsToday(path) as never;
		});

		await expect(determine({ ...MARIE_IN_BERLIN, amount: '100.00', currency: 'EUR' })).rejects.toThrow(
			'Could not determine the tax at POST /api/tax-rates/resolve: No tax rate matches DE for the tax category "STANDARD".'
		);
		expect(post).toHaveBeenCalledTimes(2);
	});

	it('declares its group, routes, permissions and feature code, and reads only', () => {
		const tool = registeredTaxTools().get('tax_determine');

		expect(tool?.annotations).toEqual(TOOL_HINTS.readOnly);
		expect(declaredToolMetadata('tax_determine')).toEqual({
			group: 'tax',
			feature: 'FEATURE_TAX',
			permissions: ['TAX_RATES_VIEW', 'TAX_REGIMES_VIEW'],
			route: { method: 'POST', path: '/api/tax-rates/resolve' },
			reads: [
				{ method: 'POST', path: '/api/tax-regimes/resolve' },
				{ method: 'POST', path: '/api/tax-rates/calculate' }
			],
			writes: false,
			preview: 'none',
			derivedEffects: false,
			legacy: false
		});
	});
});
