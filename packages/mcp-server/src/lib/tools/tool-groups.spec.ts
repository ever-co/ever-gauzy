/**
 * The tool groups: each switched per deployment by `GAUZY_MCP_TOOLS_<GROUP>` and granted per session by its
 * `<group>:read` and `<group>:write` scopes. The groups that exist today are on unless switched off, the collaboration
 * groups stay off unless switched on, and a session whose scopes name no group keeps every tool.
 *
 * Env for mcp-server module load is set in `src/test-setup.ts`.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { COLLABORATION_GROUP_SWITCHES, enabledCollaborationGroups } from './collaboration/scopes';
import { registerTool } from './tool-helper';
import { TOOL_HINTS } from './tool-hints';
import {
	allowsToolGroup,
	EXISTING_TOOL_GROUPS,
	isToolGroupEnabled,
	McpToolGroup,
	registerToolGroup,
	toolGroupAccess,
	toolGroupOf,
	toolGroupSwitch
} from './tool-groups';

const ACME_LEDGERS: McpToolGroup = { key: 'acme-ledgers', enabledByDefault: false };
const ACME_NOTES: McpToolGroup = { key: 'acme-notes', enabledByDefault: true };

const answered = async () => ({ content: [{ type: 'text' as const, text: '{}' }] });

/** A new group of two tools: one reads, one writes. */
function registerLedgerTools(server: McpServer): void {
	registerTool(server, 'list_acme_ledgers', 'Lists ledgers', {}, answered, TOOL_HINTS.readOnly);
	registerTool(server, 'create_acme_ledger', 'Creates a ledger', { name: z.string() }, answered, TOOL_HINTS.write);
}

const newServer = () => new McpServer({ name: 'tool-groups-spec', version: '0.0.0' }, { capabilities: { tools: {} } });
const toolNames = (server: McpServer) =>
	Object.keys((server as unknown as { _registeredTools: Record<string, unknown> })._registeredTools).sort();

describe('the switch of a tool group', () => {
	it('is named after the group', () => {
		expect(toolGroupSwitch('daily-plans')).toBe('GAUZY_MCP_TOOLS_DAILY_PLANS');
		expect(toolGroupSwitch('tasks')).toBe('GAUZY_MCP_TOOLS_TASKS');
		expect(COLLABORATION_GROUP_SWITCHES).toEqual({
			chat: 'GAUZY_MCP_TOOLS_CHAT',
			docs: 'GAUZY_MCP_TOOLS_DOCS',
			inbox: 'GAUZY_MCP_TOOLS_INBOX'
		});
	});

	it('turns a group on by default off only on exactly false', () => {
		expect(isToolGroupEnabled(ACME_NOTES, {})).toBe(true);
		expect(isToolGroupEnabled(ACME_NOTES, { GAUZY_MCP_TOOLS_ACME_NOTES: 'FALSE' })).toBe(true);
		expect(isToolGroupEnabled(ACME_NOTES, { GAUZY_MCP_TOOLS_ACME_NOTES: '0' })).toBe(true);
		expect(isToolGroupEnabled(ACME_NOTES, { GAUZY_MCP_TOOLS_ACME_NOTES: 'false' })).toBe(false);
	});

	it('turns a group off by default on only on exactly true, as the collaboration groups', () => {
		expect(isToolGroupEnabled(ACME_LEDGERS, {})).toBe(false);
		expect(isToolGroupEnabled(ACME_LEDGERS, { GAUZY_MCP_TOOLS_ACME_LEDGERS: '1' })).toBe(false);
		expect(isToolGroupEnabled(ACME_LEDGERS, { GAUZY_MCP_TOOLS_ACME_LEDGERS: 'true' })).toBe(true);
		expect(enabledCollaborationGroups({})).toEqual([]);
		expect(enabledCollaborationGroups({ GAUZY_MCP_TOOLS_DOCS: 'true', GAUZY_MCP_TOOLS_CHAT: 'TRUE' })).toEqual([
			'docs'
		]);
	});

	it('leaves every group that exists today on by default', () => {
		expect(EXISTING_TOOL_GROUPS.length).toBe(28);
		expect(EXISTING_TOOL_GROUPS.every((group) => isToolGroupEnabled(group, {}))).toBe(true);
	});
});

describe('the scopes of a tool group', () => {
	const groups = [ACME_LEDGERS, ACME_NOTES];

	it('lets a write scope read, and a read scope read only', () => {
		const scopes = new Set(['acme-ledgers:write', 'acme-notes:read']);

		expect(allowsToolGroup(scopes, 'acme-ledgers', 'read')).toBe(true);
		expect(allowsToolGroup(scopes, 'acme-ledgers', 'write')).toBe(true);
		expect(allowsToolGroup(scopes, 'acme-notes', 'read')).toBe(true);
		expect(allowsToolGroup(scopes, 'acme-notes', 'write')).toBe(false);
	});

	it('grants every group to a session whose scopes name none of them', () => {
		const everything = { read: true, write: true };

		expect(toolGroupAccess(ACME_NOTES, undefined, groups)).toEqual(everything);
		expect(toolGroupAccess(ACME_NOTES, new Set(), groups)).toEqual(everything);
		expect(toolGroupAccess(ACME_NOTES, new Set(['mcp.read', 'chat:read']), groups)).toEqual(everything);
	});

	it('grants exactly what the scopes name once they name a group', () => {
		const scopes = new Set(['acme-ledgers:read']);

		expect(toolGroupAccess(ACME_LEDGERS, scopes, groups)).toEqual({ read: true, write: false });
		expect(toolGroupAccess(ACME_NOTES, scopes, groups)).toEqual({ read: false, write: false });
	});
});

describe('the registration of a tool group', () => {
	const everything = { read: true, write: true };

	it('registers a new group only once the deployment switches it on', () => {
		const off = newServer();
		const on = newServer();

		expect(registerToolGroup(off, ACME_LEDGERS, registerLedgerTools, everything, {})).toEqual([]);
		expect(toolNames(off)).toEqual([]);
		registerToolGroup(on, ACME_LEDGERS, registerLedgerTools, everything, { GAUZY_MCP_TOOLS_ACME_LEDGERS: 'true' });
		expect(toolNames(on)).toEqual(['create_acme_ledger', 'list_acme_ledgers']);
		expect(toolGroupOf('create_acme_ledger')).toBe('acme-ledgers');
	});

	it('keeps the reads of a session that may only read, and nothing of a group it may not read', () => {
		const env = { GAUZY_MCP_TOOLS_ACME_LEDGERS: 'true' };
		const reads = newServer();
		const none = newServer();

		const registered = registerToolGroup(
			reads,
			ACME_LEDGERS,
			registerLedgerTools,
			{ read: true, write: false },
			env
		);
		registerToolGroup(none, ACME_LEDGERS, registerLedgerTools, { read: false, write: false }, env);

		expect(registered).toEqual(['list_acme_ledgers']);
		expect(toolNames(reads)).toEqual(['list_acme_ledgers']);
		expect(toolNames(none)).toEqual([]);
	});
});
