/**
 * An SDK transport (stdio) lists and calls the tools of the shared server itself. The shared server registered both
 * purchasing writes whatever the deployment's scopes, so `GAUZY_MCP_TOOLS_SCOPES=purchasing:read` still exposed them.
 * When such a transport connects, the server now first removes the tools of the groups added since that those scopes
 * do not grant; every tool of today stays.
 *
 * Env for mcp-server module load is set in `src/test-setup.ts`.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './mcp-server';

const PURCHASING_READS = ['purchasing_get_vendor_term', 'purchasing_list_vendor_terms', 'purchasing_order_status'];
const PURCHASING_WRITES = ['purchasing_record_receipt', 'purchasing_send_order'];

const isPurchasingTool = (name: string) => name.startsWith('purchasing_');

describe('ExtendedMcpServer — the purchasing grant on an SDK transport', () => {
	const saved = { ...process.env };

	beforeEach(() => {
		process.env['GAUZY_MCP_TOOLS_PURCHASING'] = 'true';
		delete process.env['GAUZY_MCP_TOOLS_SCOPES'];
	});

	afterEach(() => {
		process.env = { ...saved };
	});

	/** The names a server lists before any transport connects: what every caller is registered. */
	async function registeredForEveryCaller(): Promise<string[]> {
		const { server } = createMcpServer();
		const names = (await server.listTools()).map((tool) => tool.name);
		return names.sort();
	}

	async function overSdkTransport<T>(use: (client: Client) => Promise<T>): Promise<T> {
		const { server } = createMcpServer();
		const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
		const client = new Client({ name: 'grant-spec-client', version: '0.0.0' });
		await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
		try {
			return await use(client);
		} finally {
			await client.close();
			await server.close();
		}
	}

	const listedNames = (client: Client) =>
		client.listTools().then(({ tools }) => tools.map((tool) => tool.name).sort());

	it('lists the purchasing reads only, and no purchasing write, under purchasing:read', async () => {
		process.env['GAUZY_MCP_TOOLS_SCOPES'] = 'purchasing:read';
		const registered = await registeredForEveryCaller();

		const listed = await overSdkTransport(listedNames);

		expect(registered.filter(isPurchasingTool)).toEqual([...PURCHASING_READS, ...PURCHASING_WRITES].sort());
		expect(listed.filter(isPurchasingTool)).toEqual(PURCHASING_READS);
		expect(listed.filter((name) => !isPurchasingTool(name))).toEqual(
			registered.filter((name) => !isPurchasingTool(name))
		);
	});

	it('answers a call of a purchasing write as not found under purchasing:read', async () => {
		process.env['GAUZY_MCP_TOOLS_SCOPES'] = 'purchasing:read';

		const answer = await overSdkTransport((client) =>
			client.callTool({ name: 'purchasing_send_order', arguments: { purchaseOrderId: 'po-1' } })
		);

		expect(answer.isError).toBe(true);
		expect(JSON.stringify(answer.content)).toContain('purchasing_send_order not found');
	});

	it('keeps every purchasing tool without a fallback list (a local server speaks for its one user)', async () => {
		const listed = await overSdkTransport(listedNames);

		expect(listed.filter(isPurchasingTool)).toEqual([...PURCHASING_READS, ...PURCHASING_WRITES].sort());
	});

	it('lists no purchasing tool under a list that names no purchasing scope, and every tool of today', async () => {
		process.env['GAUZY_MCP_TOOLS_SCOPES'] = 'chat:read';
		const registered = await registeredForEveryCaller();

		const listed = await overSdkTransport(listedNames);

		expect(listed.filter(isPurchasingTool)).toEqual([]);
		expect(listed).toEqual(registered.filter((name) => !isPurchasingTool(name)));
	});
});
