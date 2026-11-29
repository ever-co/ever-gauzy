import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { HttpTransport } from './http-transport';
import { registerPurchasingTools } from '../tools/purchasing';

function transportOver(mcpServer: unknown) {
	const transport = Object.create(HttpTransport.prototype) as any;
	Object.assign(transport, { mcpServer });
	transport.callTool = jest.fn(async () => ({ content: [] }));
	return transport;
}

async function routed(transport: any, method: string, params: Record<string, unknown>, tokenScopes?: string[]) {
	const sent: any[] = [];
	const answerTo = {
		start: async () => undefined,
		close: async () => undefined,
		send: (r: unknown) => sent.push(r)
	};
	let tokenInfo;
	if (tokenScopes) {
		tokenInfo = { valid: true, subject: 'user-1', clientId: 'client-1', scopes: tokenScopes };
	}
	await transport.routeMcpRequest(method, params, 1, answerTo, undefined, tokenInfo);
	return sent[0];
}

const listed = async (transport: any, tokenScopes?: string[]): Promise<string[]> =>
	(await routed(transport, 'tools/list', {}, tokenScopes)).result.tools.map((tool: { name: string }) => tool.name);

const callOf = (name: string) => ({ name, arguments: {} });

/**
 * The HTTP transport filtered only the collaboration tools by the request's scopes, so a request whose token held
 * `purchasing:read` (or only `mcp.read`) listed and ran `purchasing_send_order`. It now lists and runs the tools of
 * the groups added since as the request's grant allows; every tool of today is listed and run as before.
 *
 * The transport is built without its constructor: only the request router, the server and the tool call are needed.
 */
describe('HttpTransport — the purchasing grant of a request', () => {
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
	});

	const build = () => transportOver({ listTools: async () => TOOLS });

	it('lists and runs the purchasing reads only for an mcp.read token, and every tool of today as before', async () => {
		const transport = build();

		const send = await routed(transport, 'tools/call', callOf('purchasing_send_order'), ['mcp.read']);

		expect(await listed(transport, ['mcp.read'])).toEqual(['purchasing_order_status', 'create_task']);
		expect(send.error.data).toContain("Tool 'purchasing_send_order' not found");
		expect(transport.callTool).not.toHaveBeenCalled();
		await routed(transport, 'tools/call', callOf('create_task'), ['mcp.read']);
		expect(transport.callTool).toHaveBeenCalledTimes(1);
	});

	it('refuses the purchasing writes to a token that names purchasing:read, though it also holds mcp.write', async () => {
		const transport = build();

		const send = await routed(transport, 'tools/call', callOf('purchasing_send_order'), [
			'mcp.write',
			'purchasing:read'
		]);

		expect(await listed(transport, ['mcp.write', 'purchasing:read'])).toEqual([
			'purchasing_order_status',
			'create_task'
		]);
		expect(send.error.data).toContain("Tool 'purchasing_send_order' not found");
		expect(transport.callTool).not.toHaveBeenCalled();
	});

	it('lists and runs a purchasing write for a token that holds purchasing:write', async () => {
		const transport = build();

		await routed(transport, 'tools/call', callOf('purchasing_send_order'), ['purchasing:write']);

		expect(await listed(transport, ['purchasing:write'])).toEqual(TOOLS.map((tool) => tool.name));
		expect(transport.callTool).toHaveBeenCalledTimes(1);
	});

	it("grants a request without a token by the deployment's scopes", async () => {
		process.env['GAUZY_MCP_TOOLS_SCOPES'] = 'purchasing:read';
		const transport = build();

		const send = await routed(transport, 'tools/call', callOf('purchasing_record_receipt'));

		expect(await listed(transport)).toEqual(['purchasing_order_status', 'create_task']);
		expect(send.error.data).toContain("Tool 'purchasing_record_receipt' not found");
	});

	it('grants a request without a token no purchasing tool under a list that names no purchasing scope', async () => {
		process.env['GAUZY_MCP_TOOLS_SCOPES'] = 'chat:read';
		const transport = build();

		const status = await routed(transport, 'tools/call', callOf('purchasing_order_status'));
		await routed(transport, 'tools/call', callOf('create_task'));

		expect(await listed(transport)).toEqual(['create_task']);
		expect(status.error.data).toContain("Tool 'purchasing_order_status' not found");
		expect(transport.callTool).toHaveBeenCalledTimes(1);
	});

	it('grants a request without a token every purchasing tool when no list is configured', async () => {
		const transport = build();

		expect(await listed(transport)).toEqual(TOOLS.map((tool) => tool.name));
	});
});
