import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiClient } from '../common/api-client';
import { sanitizeErrorMessage } from '../common/error-utils';
import { registerReadTool } from './tool-conventions';
import { ToolArgs } from './tool-helper';
import { McpToolRoute } from './tool-metadata';
import { buildListQuery, validateOrganizationContext } from './utils';

const PURCHASE_ORDERS_PATH = '/api/purchase-orders';
const VENDOR_TERMS_PATH = '/api/vendor-product-terms';

/** What every purchasing tool declares: its group and the feature code its routes are gated by. */
const PURCHASING = { group: 'purchasing', feature: 'FEATURE_PURCHASING' };

const PURCHASE_ORDER: McpToolRoute = { method: 'GET', path: '/api/purchase-orders/:id' };
const PURCHASE_ORDER_FLOW: McpToolRoute = { method: 'GET', path: '/api/purchase-orders/:id/flow' };
const PURCHASE_ORDER_LIST: McpToolRoute = { method: 'GET', path: '/api/purchase-orders' };
const VENDOR_TERM: McpToolRoute = { method: 'GET', path: '/api/vendor-product-terms/:id' };
const VENDOR_TERM_LIST: McpToolRoute = { method: 'GET', path: '/api/vendor-product-terms' };

const DEFAULT_PAGE_SIZE = 20;

interface PurchaseOrderStatusArgs extends ToolArgs {
	purchaseOrderId?: string;
	number?: string;
}

interface VendorTermListArgs extends ToolArgs {
	vendorId?: string;
	variantId?: string;
	status?: string;
	currency?: string;
	vendorProductCode?: string;
	page?: number;
	limit?: number;
}

interface ListPage {
	items?: unknown[];
	total?: number;
}

/** Makes an API call; a failure is answered with what was being done and the reason the API gave. */
async function explained<T>(action: string, call: () => Promise<T>): Promise<T> {
	try {
		return await call();
	} catch (error) {
		throw new Error(`${action}: ${sanitizeErrorMessage(error)}`, { cause: error });
	}
}

/** The order a call names: its id, else the order of the caller's organization with that number. */
async function purchaseOrderIdOf({ purchaseOrderId, number }: PurchaseOrderStatusArgs): Promise<string> {
	if (purchaseOrderId) {
		return purchaseOrderId;
	}
	if (!number) {
		throw new Error('Name the purchase order: its purchaseOrderId or its number.');
	}
	const scope = validateOrganizationContext();
	const params = buildListQuery(scope, { number }, { limit: 1 });
	const page = await apiClient.get<ListPage>(PURCHASE_ORDERS_PATH, { params });
	const [order] = (page?.items ?? []) as Array<{ id: string }>;
	if (!order) {
		throw new Error(`No purchase order numbered ${number} in this organization.`);
	}
	return order.id;
}

/** The order with its lines, receipts and supplier, and its document flow. */
async function readPurchaseOrderStatus(args: PurchaseOrderStatusArgs) {
	const id = await purchaseOrderIdOf(args);
	const order = await apiClient.get(`${PURCHASE_ORDERS_PATH}/${id}`);
	const flow = await apiClient.get(`${PURCHASE_ORDERS_PATH}/${id}/flow`);
	return { order, flow };
}

/** The page after this one, or nothing when this one holds the last rows. */
function nextPageOf(total: number, page: number, limit: number): number | null {
	if (page * limit >= total) {
		return null;
	}
	return page + 1;
}

async function listVendorTerms(args: VendorTermListArgs) {
	const { page = 1, limit = DEFAULT_PAGE_SIZE, vendorId, variantId, status, currency, vendorProductCode } = args;
	const scope = validateOrganizationContext();
	const where = { vendorId, variantId, status, currency, vendorProductCode };
	const params = buildListQuery(scope, where, { page, limit });
	const answer = await apiClient.get<ListPage>(VENDOR_TERMS_PATH, { params });
	const items = answer?.items ?? [];
	const total = answer?.total ?? items.length;
	const nextPage = nextPageOf(total, page, limit);
	return { items, total, page, limit, nextPage };
}

function registerPurchaseOrderStatusTool(server: McpServer): void {
	registerReadTool<PurchaseOrderStatusArgs>(server, {
		name: 'purchasing_order_status',
		description:
			'The status of a purchase order, named by its id or its number: the order with its lines, receipts, ' +
			'supplier and dates, and its document flow (per line what was ordered, received, damaged, billed and is ' +
			'still open; the receipts and the bills downstream). Reads GET /purchase-orders/:id and ' +
			'GET /purchase-orders/:id/flow under PURCHASE_ORDERS_VIEW, where FEATURE_PURCHASING is on.',
		schema: {
			purchaseOrderId: z
				.string()
				.uuid()
				.optional()
				.describe('The purchase order, for example 6f1c2a4e-8b3d-4c5e-9f60-1a2b3c4d5e6f'),
			number: z.string().min(1).max(64).optional().describe('Or its number, for example PO-0042')
		},
		metadata: {
			...PURCHASING,
			permissions: ['PURCHASE_ORDERS_VIEW'],
			route: PURCHASE_ORDER,
			reads: [PURCHASE_ORDER_FLOW, PURCHASE_ORDER_LIST]
		},
		read: (args) => explained('Could not read the purchase order', () => readPurchaseOrderStatus(args))
	});
}

function registerVendorTermListTool(server: McpServer): void {
	registerReadTool<VendorTermListArgs>(server, {
		name: 'purchasing_list_vendor_terms',
		description:
			"The negotiated terms with the organization's suppliers (price per base unit, discount, quantity break, " +
			'pack, lead time, over-receipt allowance, validity), filtered by supplier, variant, status, currency or ' +
			'supplier product code, a page at a time. Reads GET /vendor-product-terms under VENDOR_TERMS_VIEW, where ' +
			'FEATURE_PURCHASING is on.',
		schema: {
			vendorId: z.string().uuid().optional().describe('One supplier (organization vendor)'),
			variantId: z.string().uuid().optional().describe('One product variant'),
			status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE']).optional().describe('One status, for example ACTIVE'),
			currency: z.string().length(3).optional().describe('One currency, ISO 4217, for example EUR'),
			vendorProductCode: z.string().max(64).optional().describe("The supplier's own product code"),
			page: z.number().int().min(1).optional().describe('The page, from 1 (default 1)'),
			limit: z.number().int().min(1).max(100).optional().describe('Terms per page (default 20, at most 100)')
		},
		metadata: { ...PURCHASING, permissions: ['VENDOR_TERMS_VIEW'], route: VENDOR_TERM_LIST },
		read: (args) => explained('Could not list the vendor terms', () => listVendorTerms(args))
	});
}

function registerVendorTermTool(server: McpServer): void {
	registerReadTool<{ id: string }>(server, {
		name: 'purchasing_get_vendor_term',
		description:
			'One negotiated term with a supplier, by id. Reads GET /vendor-product-terms/:id under VENDOR_TERMS_VIEW, ' +
			'where FEATURE_PURCHASING is on.',
		schema: {
			id: z.string().uuid().describe('The term, for example the id purchasing_list_vendor_terms answers')
		},
		metadata: { ...PURCHASING, permissions: ['VENDOR_TERMS_VIEW'], route: VENDOR_TERM },
		read: ({ id }) => explained('Could not read the vendor term', () => apiClient.get(`${VENDOR_TERMS_PATH}/${id}`))
	});
}

/**
 * The purchasing tools, over the purchasing routes: each call runs as the signed-in user, under the route's own
 * permission and feature code.
 */
export function registerPurchasingTools(server: McpServer): void {
	registerPurchaseOrderStatusTool(server);
	registerVendorTermListTool(server);
	registerVendorTermTool(server);
}
