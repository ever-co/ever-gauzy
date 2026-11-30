import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiClient } from '../common/api-client';
import { sanitizeErrorMessage } from '../common/error-utils';
import { registerReadTool } from './tool-conventions';
import { ToolArgs } from './tool-helper';
import { McpToolRoute } from './tool-metadata';
import { buildListQuery, validateOrganizationContext } from './utils';

const PLANS_PATH = '/api/subscription-plans';
const SUBSCRIPTIONS_PATH = '/api/subscriptions';
const BILLINGS_PATH = '/api/subscription-billings';

/** What every subscription tool declares: its group and the feature code its routes are gated by. */
const SUBSCRIPTIONS = { group: 'subscriptions', feature: 'FEATURE_SUBSCRIPTION' };

const PLAN_LIST: McpToolRoute = { method: 'GET', path: '/api/subscription-plans' };
const SUBSCRIPTION: McpToolRoute = { method: 'GET', path: '/api/subscriptions/:id' };
const SUBSCRIPTION_LIST: McpToolRoute = { method: 'GET', path: '/api/subscriptions' };
const UPCOMING_BILLING: McpToolRoute = { method: 'GET', path: '/api/subscriptions/:id/upcoming-billing' };
const BILLING_LIST: McpToolRoute = { method: 'GET', path: '/api/subscription-billings' };

const DEFAULT_PAGE_SIZE = 20;

const BILLING_PERIODS = ['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'] as const;
const SUBSCRIPTION_STATUSES = ['PENDING', 'ACTIVE', 'PAUSED', 'CANCELED', 'EXPIRED', 'FAILED'] as const;
const BILLING_STATUSES = ['PENDING', 'INVOICED', 'PAID', 'FAILED', 'REFUNDED', 'WAIVED'] as const;

/** The status the API answers a request it refuses as invalid with, such as a subscription without lines to price. */
const BAD_REQUEST = 400;

interface PageArgs extends ToolArgs {
	page?: number;
	limit?: number;
}

interface PlanListArgs extends PageArgs {
	isActive?: boolean;
	billingPeriod?: string;
	currency?: string;
	code?: string;
}

interface SubscriptionSearchArgs extends PageArgs {
	status?: string;
	planId?: string;
	customerId?: string;
}

interface BillingListArgs extends PageArgs {
	subscriptionId?: string;
	status?: string;
}

interface ListPage {
	items?: unknown[];
	total?: number;
}

/** The next billing of a subscription, as `GET /subscriptions/:id/upcoming-billing` answers it. */
interface UpcomingBilling {
	subscriptionId: string;
	amount: string;
	currency: string;
	periodStart: string;
	periodEnd: string;
	nextBillingAt: string;
}

/** The next billing of a subscription, or why the route refused to price it. */
interface UpcomingRead {
	billing: UpcomingBilling | null;
	refusal: string | null;
}

/** Makes an API call; a failure is answered with what was being done and the reason the API gave. */
async function explained<T>(action: string, call: () => Promise<T>): Promise<T> {
	try {
		return await call();
	} catch (error) {
		// No cause: the HTTP error holds the request headers (the token), which the transports log in full
		throw new Error(`${action}: ${sanitizeErrorMessage(error)}`);
	}
}

/** The page after this one, or nothing when this one holds the last rows. */
function nextPageOf(total: number, page: number, limit: number): number | null {
	if (page * limit >= total) {
		return null;
	}
	return page + 1;
}

/** What a list tool answers of one page of a list route: its rows and total, the page, and the page after it. */
function pageAnswerOf(answer: ListPage | undefined, page: number, limit: number) {
	const items = answer?.items ?? [];
	const total = answer?.total ?? items.length;
	const nextPage = nextPageOf(total, page, limit);
	return { items, total, page, limit, nextPage };
}

/** One page of a list route of the caller's organization, filtered by `where`. */
async function readPage(
	path: string,
	where: Record<string, unknown>,
	{ page = 1, limit = DEFAULT_PAGE_SIZE }: PageArgs
) {
	const scope = validateOrganizationContext();
	const params = buildListQuery(scope, where, { page, limit });
	const answer = await apiClient.get<ListPage>(path, { params });
	return pageAnswerOf(answer, page, limit);
}

function listPlans(args: PlanListArgs) {
	const { isActive, billingPeriod, currency, code } = args;
	return readPage(PLANS_PATH, { isActive, billingPeriod, currency, code }, args);
}

function searchSubscriptions(args: SubscriptionSearchArgs) {
	const { status, planId, customerId } = args;
	return readPage(SUBSCRIPTIONS_PATH, { status, planId, customerId }, args);
}

function listBillings(args: BillingListArgs) {
	const { subscriptionId, status } = args;
	return readPage(BILLINGS_PATH, { subscriptionId, status }, args);
}

function isBadRequest(error: unknown): boolean {
	const status = (error as { response?: { status?: unknown } } | undefined)?.response?.status;
	return status === BAD_REQUEST;
}

/** The route answers an empty body when the subscription will not bill again as it stands. */
function upcomingBillingOf(answer: unknown): UpcomingBilling | null {
	const previewed = typeof answer === 'object' && answer !== null;
	if (previewed) {
		return answer as UpcomingBilling;
	}
	return null;
}

/**
 * The next billing of a subscription. A subscription the route refuses to price (one without recurring lines) answers
 * the reason; any other failure is thrown.
 */
async function readUpcomingBilling(subscriptionId: string): Promise<UpcomingRead> {
	try {
		const answer = await apiClient.get<unknown>(`${SUBSCRIPTIONS_PATH}/${subscriptionId}/upcoming-billing`);
		return { billing: upcomingBillingOf(answer), refusal: null };
	} catch (error) {
		if (!isBadRequest(error)) {
			throw error;
		}
		return { billing: null, refusal: sanitizeErrorMessage(error) };
	}
}

async function readSubscription(subscriptionId: string) {
	const subscription = await apiClient.get(`${SUBSCRIPTIONS_PATH}/${subscriptionId}`);
	const upcoming = await readUpcomingBilling(subscriptionId);
	return { subscription, upcomingBilling: upcoming.billing, upcomingBillingRefusal: upcoming.refusal };
}

/** The inputs of a page of a list tool. */
const PAGE_SCHEMA = {
	page: z.number().int().min(1).optional().describe('The page, from 1 (default 1)'),
	limit: z.number().int().min(1).max(100).optional().describe('Rows per page (default 20, at most 100)')
};

function registerPlanListTool(server: McpServer): void {
	registerReadTool<PlanListArgs>(server, {
		name: 'subscription_plans_list',
		description:
			"The organization's subscription plans (code, name, billing period and interval, currency, trial days, " +
			'setup fee, discount, cycle limit, the product or variant they deliver), filtered by whether they are ' +
			'active, their billing period, currency or code, a page at a time. Reads GET /subscription-plans under ' +
			'SUBSCRIPTIONS_VIEW, where FEATURE_SUBSCRIPTION is on.',
		schema: {
			isActive: z
				.boolean()
				.optional()
				.describe('Only the plans open to new subscriptions (true) or closed (false)'),
			billingPeriod: z.enum(BILLING_PERIODS).optional().describe('One billing period, for example MONTHLY'),
			currency: z.string().length(3).optional().describe('One currency, ISO 4217, for example EUR'),
			code: z.string().min(1).max(64).optional().describe('The plan with this code, for example PRO-MONTHLY'),
			...PAGE_SCHEMA
		},
		metadata: { ...SUBSCRIPTIONS, permissions: ['SUBSCRIPTIONS_VIEW'], route: PLAN_LIST },
		read: (args) => explained('Could not list the subscription plans', () => listPlans(args))
	});
}

function registerSubscriptionSearchTool(server: McpServer): void {
	registerReadTool<SubscriptionSearchArgs>(server, {
		name: 'subscriptions_search',
		description:
			"The organization's subscriptions (plan, customer, status, quantity, currency, current period, next " +
			'billing, cycles billed, pause and cancellation), filtered by status, plan or customer, a page at a time. ' +
			'Reads GET /subscriptions under SUBSCRIPTIONS_VIEW, where FEATURE_SUBSCRIPTION is on.',
		schema: {
			status: z.enum(SUBSCRIPTION_STATUSES).optional().describe('One status, for example ACTIVE'),
			planId: z
				.string()
				.uuid()
				.optional()
				.describe('One plan, for example an id subscription_plans_list answers'),
			customerId: z.string().uuid().optional().describe('One customer (organization contact)'),
			...PAGE_SCHEMA
		},
		metadata: { ...SUBSCRIPTIONS, permissions: ['SUBSCRIPTIONS_VIEW'], route: SUBSCRIPTION_LIST },
		read: (args) => explained('Could not search the subscriptions', () => searchSubscriptions(args))
	});
}

function registerSubscriptionGetTool(server: McpServer): void {
	registerReadTool<{ subscriptionId: string }>(server, {
		name: 'subscriptions_get',
		description:
			'One subscription with its recurring lines and its billing cycles, newest period first, and its next ' +
			'billing as the next cycle would bill it (amount, currency, period and when it is due), or null when it ' +
			'will not bill again as it stands. A subscription whose next billing cannot be priced, such as one ' +
			'without recurring lines, answers the reason in upcomingBillingRefusal. Reads GET /subscriptions/:id and ' +
			'GET /subscriptions/:id/upcoming-billing under SUBSCRIPTIONS_VIEW, where FEATURE_SUBSCRIPTION is on; ' +
			'nothing is billed.',
		schema: {
			subscriptionId: z
				.string()
				.uuid()
				.describe('The subscription, for example an id subscriptions_search answers')
		},
		metadata: {
			...SUBSCRIPTIONS,
			permissions: ['SUBSCRIPTIONS_VIEW'],
			route: SUBSCRIPTION,
			reads: [UPCOMING_BILLING]
		},
		read: ({ subscriptionId }) =>
			explained('Could not read the subscription', () => readSubscription(subscriptionId))
	});
}

function registerBillingListTool(server: McpServer): void {
	registerReadTool<BillingListArgs>(server, {
		name: 'subscription_billings_list',
		description:
			"The billing cycles of the organization's subscriptions (period, amount, currency, status, the order it " +
			'raised, attempts and the next retry of a failed charge), filtered by subscription or status, a page at a ' +
			'time. Reads GET /subscription-billings under SUBSCRIPTIONS_VIEW, where FEATURE_SUBSCRIPTION is on.',
		schema: {
			subscriptionId: z.string().uuid().optional().describe('The cycles of one subscription'),
			status: z.enum(BILLING_STATUSES).optional().describe('One status, for example FAILED'),
			...PAGE_SCHEMA
		},
		metadata: { ...SUBSCRIPTIONS, permissions: ['SUBSCRIPTIONS_VIEW'], route: BILLING_LIST },
		read: (args) => explained('Could not list the billing cycles', () => listBillings(args))
	});
}

/**
 * The subscription tools, over the subscription routes: each call runs as the signed-in user, in the organization
 * the user is signed in to, under the route's own permission and feature code.
 */
export function registerSubscriptionTools(server: McpServer): void {
	registerPlanListTool(server);
	registerSubscriptionSearchTool(server);
	registerSubscriptionGetTool(server);
	registerBillingListTool(server);
}
