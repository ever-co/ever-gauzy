import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebSocketTransport } from './websocket-transport';
import { registerPurchasingTools } from '../tools/purchasing';

const OPEN = 1;

function transportListing(tools: unknown, validation: () => Record<string, unknown>) {
	const transport = Object.create(WebSocketTransport.prototype) as any;
	Object.assign(transport, {
		transportConfig: { trustedProxies: [] },
		connections: new Map(),
		authorizationConfig: { enabled: true, requiredScopes: ['mcp.read'] },
		tokenValidator: { validateToken: jest.fn(async () => validation()) },
		cachedTools: tools,
		cacheTimestamp: Date.now(),
		CACHE_TTL: 60_000
	});
	transport.callTool = jest.fn(async () => ({ content: [] }));
	return transport;
}

const socket = () => ({ on: jest.fn(), close: jest.fn(), send: jest.fn(), readyState: OPEN, bufferedAmount: 0 });
const request = (remoteAddress: string, token?: string) =>
	({
		socket: { remoteAddress },
		headers: {
			host: remoteAddress === '127.0.0.1' ? 'localhost:3002' : 'mcp.example.test',
			...(token && { authorization: `Bearer ${token}` })
		},
		url: '/sse'
	}) as any;

async function connected(transport: any, remoteAddress: string, token?: string) {
	await transport.handleConnection(socket(), request(remoteAddress, token));
	return [...transport.connections.values()][0];
}

async function routed(transport: any, connection: any, method: string, params: Record<string, unknown>) {
	const sent: any[] = [];
	const answerTo = {
		start: async () => undefined,
		close: async () => undefined,
		send: (r: unknown) => sent.push(r)
	};
	await transport.routeMcpRequest(method, params, 1, answerTo, connection);
	return sent[0];
}

const listed = async (transport: any, connection: any): Promise<string[]> =>
	(await routed(transport, connection, 'tools/list', {})).result.tools.map((tool: { name: string }) => tool.name);

/**
 * The WebSocket transport filtered only the collaboration tools by the connection's scopes, so a connection whose
 * token held `purchasing:read` (or only `mcp.read`) listed and ran `purchasing_send_order`. It now lists and runs the
 * tools of the groups added since as the connection's grant allows; every tool of today is listed and run as before.
 *
 * The transport is built without its constructor; the token validator is a stand-in.
 */
describe('WebSocketTransport — the purchasing grant of a connection', () => {
	const TOOLS = [{ name: 'purchasing_order_status' }, { name: 'purchasing_send_order' }, { name: 'create_task' }];
	const saved = { ...process.env };

	beforeAll(() => {
		// Declares the metadata of the purchasing tools, which says their group and whether each writes.
		registerPurchasingTools(
			new McpServer({ name: 'grant-spec', version: '0.0.0' }, { capabilities: { tools: {} } })
		);
	});

	beforeEach(() => {
		process.env['GAUZY_MCP_TOOLS_PURCHASING'] = 'true';
		delete process.env['GAUZY_MCP_TOOLS_SCOPES'];
	});

	afterEach(() => {
		process.env = { ...saved };
		jest.restoreAllMocks();
	});

	const build = (validation: () => Record<string, unknown>) => transportListing(TOOLS, validation);

	it('lists and runs the purchasing reads only for an mcp.read token, and every tool of today as before', async () => {
		const transport = build(() => ({ valid: true, subject: 'user-1', scopes: ['mcp.read'] }));
		const connection = await connected(transport, '203.0.113.7', 'good');

		const send = await routed(transport, connection, 'tools/call', {
			name: 'purchasing_send_order',
			arguments: {}
		});

		expect(await listed(transport, connection)).toEqual(['purchasing_order_status', 'create_task']);
		expect(send.error.data).toContain("Tool 'purchasing_send_order' not found");
		expect(transport.callTool).not.toHaveBeenCalled();
		await routed(transport, connection, 'tools/call', { name: 'create_task', arguments: {} });
		expect(transport.callTool).toHaveBeenCalledTimes(1);
	});

	it('refuses the purchasing writes to a token that names purchasing:read, though it also holds mcp.write', async () => {
		const transport = build(() => ({ valid: true, subject: 'user-1', scopes: ['mcp.write', 'purchasing:read'] }));
		const connection = await connected(transport, '203.0.113.7', 'good');

		const send = await routed(transport, connection, 'tools/call', {
			name: 'purchasing_send_order',
			arguments: {}
		});

		expect(await listed(transport, connection)).toEqual(['purchasing_order_status', 'create_task']);
		expect(send.error.data).toContain("Tool 'purchasing_send_order' not found");
	});

	it('lists and runs a purchasing write for a token that holds purchasing:write', async () => {
		const transport = build(() => ({ valid: true, subject: 'user-1', scopes: ['purchasing:write'] }));
		const connection = await connected(transport, '203.0.113.7', 'good');

		await routed(transport, connection, 'tools/call', { name: 'purchasing_send_order', arguments: {} });

		expect(await listed(transport, connection)).toEqual(TOOLS.map((tool) => tool.name));
		expect(transport.callTool).toHaveBeenCalledTimes(1);
	});

	it("grants a connection from this machine without a token by the deployment's scopes", async () => {
		process.env['GAUZY_MCP_TOOLS_SCOPES'] = 'purchasing:read';
		const transport = build(() => ({ valid: false }));
		const connection = await connected(transport, '127.0.0.1');

		expect(await listed(transport, connection)).toEqual(['purchasing_order_status', 'create_task']);
	});

	it('grants a connection without a token no purchasing tool under a list that names no purchasing scope', async () => {
		process.env['GAUZY_MCP_TOOLS_SCOPES'] = 'chat:read';
		const transport = build(() => ({ valid: false }));
		const connection = await connected(transport, '127.0.0.1');

		const status = await routed(transport, connection, 'tools/call', {
			name: 'purchasing_order_status',
			arguments: {}
		});
		await routed(transport, connection, 'tools/call', { name: 'create_task', arguments: {} });

		expect(await listed(transport, connection)).toEqual(['create_task']);
		expect(status.error.data).toContain("Tool 'purchasing_order_status' not found");
		expect(transport.callTool).toHaveBeenCalledTimes(1);
	});

	it('grants a connection without a token every purchasing tool when no list is configured', async () => {
		const transport = build(() => ({ valid: false }));
		const connection = await connected(transport, '127.0.0.1');

		expect(await listed(transport, connection)).toEqual(TOOLS.map((tool) => tool.name));
	});
});
