import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAuthTools } from './auth';
import { registerTimerTools } from './timer';
import { registerProjectTools } from './projects';
import { registerTaskTools } from './tasks';
import { registerEmployeeTools } from './employees';
import { registerDailyPlanTools } from './daily-plan';
import { registerOrganizationContactTools } from './organization-contact';
import { registerTestTools } from './test-connection';
import { registerProductTools } from './products';
import { registerProductCategoryTools } from './product-categories';
import { registerInvoiceTools } from './invoices';
import { registerExpenseTools } from './expenses';
import { registerGoalTools } from './goals';
import { registerKeyResultTools } from './key-results';
import { registerDealTools } from './deals';
import { registerCandidateTools } from './candidates';
import { registerPaymentTools } from './payments';
import { registerMerchantTools } from './merchants';
import { registerIncomeTools } from './incomes';
import { registerEquipmentTools } from './equipment';
import { registerCommentTools } from './comments';
import { registerReportTools } from './reports';
import { registerTimeOffTools } from './time-off';
import { registerEmployeeAwardTools } from './employee-awards';
import { registerActivityLogTools } from './activity-logs';
import { registerWarehouseTools } from './warehouses';
import { registerPipelineTools } from './pipelines';
import { registerSkillTools } from './skills';
import { registerPurchasingTools } from './purchasing';
import { registerCollaborationTools } from './collaboration';
import { collaborationScopesOf } from './collaboration/scopes';
import {
	EXISTING_TOOL_GROUPS,
	ExistingToolGroupKey,
	McpToolGroup,
	OPT_IN_TOOL_GROUPS,
	OptInToolGroupKey,
	registerToolGroup,
	toolGroupAccess
} from './tool-groups';

type RegisterGroup = (server: McpServer, sessionId?: string) => void;

/** The function that registers each group that exists today. */
const REGISTER_EXISTING_GROUP: Readonly<Record<ExistingToolGroupKey, RegisterGroup>> = {
	auth: registerAuthTools,
	timer: registerTimerTools,
	projects: registerProjectTools,
	tasks: registerTaskTools,
	employees: registerEmployeeTools,
	'daily-plans': registerDailyPlanTools,
	'organization-contacts': registerOrganizationContactTools,
	test: registerTestTools,
	products: registerProductTools,
	'product-categories': registerProductCategoryTools,
	invoices: registerInvoiceTools,
	expenses: registerExpenseTools,
	goals: registerGoalTools,
	'key-results': registerKeyResultTools,
	deals: registerDealTools,
	candidates: registerCandidateTools,
	payments: registerPaymentTools,
	merchants: registerMerchantTools,
	incomes: registerIncomeTools,
	equipment: registerEquipmentTools,
	comments: registerCommentTools,
	reports: registerReportTools,
	'time-off': registerTimeOffTools,
	'employee-awards': registerEmployeeAwardTools,
	'activity-logs': registerActivityLogTools,
	warehouses: registerWarehouseTools,
	pipelines: registerPipelineTools,
	skills: registerSkillTools
};

/** The function that registers each group added since, off unless switched on. */
const REGISTER_OPT_IN_GROUP: Readonly<Record<OptInToolGroupKey, RegisterGroup>> = {
	purchasing: registerPurchasingTools
};

/** The groups an added group is granted among: the scopes of a session that names any of them decide. */
const GROUPS_GRANTED_WITH_OPT_IN: readonly McpToolGroup[] = [...EXISTING_TOOL_GROUPS, ...OPT_IN_TOOL_GROUPS];

/**
 * The scopes the groups are granted under: a server made for one session registers under that session's scopes, the
 * shared server (no session) registers every enabled group and leaves each request to its transport.
 */
function sessionScopesOf(sessionId: string | undefined): ReadonlySet<string> | undefined {
	if (sessionId === undefined) {
		return undefined;
	}
	return collaborationScopesOf(sessionId);
}

/** Registers each group the deployment enables, under what the session's scopes allow among `grantedAmong`. */
function registerGroups<K extends string>(
	server: McpServer,
	groups: ReadonlyArray<McpToolGroup & { key: K }>,
	registerOf: Readonly<Record<K, RegisterGroup>>,
	grantedAmong: readonly McpToolGroup[],
	scopes: ReadonlySet<string> | undefined,
	sessionId: string | undefined
): void {
	for (const group of groups) {
		const access = toolGroupAccess(group, scopes, grantedAmong);
		const register = (target: McpServer) => registerOf[group.key](target, sessionId);
		registerToolGroup(server, group, register, access);
	}
}

/**
 * Register every MCP tool module on the given server.
 * Shared by production server bootstrap and schema regression tests.
 */
export function registerAllMcpTools(server: McpServer, sessionId?: string): void {
	// The groups that exist today: each on unless its switch (GAUZY_MCP_TOOLS_<GROUP>) is exactly `false`, and all of
	// them for a session whose scopes name none of their `<group>:read|write` scopes.
	const scopes = sessionScopesOf(sessionId);
	registerGroups(server, EXISTING_TOOL_GROUPS, REGISTER_EXISTING_GROUP, EXISTING_TOOL_GROUPS, scopes, sessionId);
	// The collaboration groups (chat, docs, inbox): each enabled per deployment, each under the session's scopes.
	registerCollaborationTools(server, sessionId);
	// The groups added since: each registered only once its switch is exactly `true`. A session whose scopes name
	// only groups of today does not get them; the groups of today are granted as before, whatever these scopes say.
	registerGroups(server, OPT_IN_TOOL_GROUPS, REGISTER_OPT_IN_GROUP, GROUPS_GRANTED_WITH_OPT_IN, scopes, sessionId);
}
