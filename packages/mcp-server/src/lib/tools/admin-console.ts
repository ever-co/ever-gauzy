import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiClient } from '../common/api-client';
import { explained } from '../common/error-utils';
import { registerReadTool } from './tool-conventions';
import { ToolArgs } from './tool-helper';
import { McpToolRoute } from './tool-metadata';
import { pageAnswerOf } from './utils';

const JOBS_PATH = '/api/admin/jobs';
const DEAD_LETTERS_PATH = '/api/admin/dead-letters';
const WORKERS_PATH = '/api/admin/workers';
const QUEUES_PATH = '/api/admin/queues';
const PLUGINS_PATH = '/api/admin/plugins';
const SETTINGS_HUB_PATH = '/api/admin/settings-hub';
const DEPLOYMENT_SWITCHES_PATH = '/api/admin/deployment-switches';
const INSTALLATION_SETTINGS_PATH = '/api/admin/installation/settings';

/** What every console tool declares: its group and the feature code its routes are gated by. */
const ADMIN_CONSOLE = { group: 'admin-console', feature: 'FEATURE_ADMIN_CONSOLE' };

const JOB_LIST: McpToolRoute = { method: 'GET', path: '/api/admin/jobs' };
const JOB: McpToolRoute = { method: 'GET', path: '/api/admin/jobs/:jobId' };
const JOB_RUNS: McpToolRoute = { method: 'GET', path: '/api/admin/jobs/:jobId/runs' };
const DEAD_LETTER_LIST: McpToolRoute = { method: 'GET', path: '/api/admin/dead-letters' };
const DEAD_LETTER: McpToolRoute = { method: 'GET', path: '/api/admin/dead-letters/:id' };
const WORKER_LIST: McpToolRoute = { method: 'GET', path: '/api/admin/workers' };
const QUEUE_LIST: McpToolRoute = { method: 'GET', path: '/api/admin/queues' };
const PLUGIN_LIST: McpToolRoute = { method: 'GET', path: '/api/admin/plugins' };
const SETTINGS_HUB: McpToolRoute = { method: 'GET', path: '/api/admin/settings-hub' };
const DEPLOYMENT_SWITCHES: McpToolRoute = { method: 'GET', path: '/api/admin/deployment-switches' };
const INSTALLATION_SETTINGS: McpToolRoute = { method: 'GET', path: '/api/admin/installation/settings' };

const DEFAULT_PAGE_SIZE = 20;

/** The longest job id the run ledger and the console's tables hold. */
const LONGEST_JOB_ID = 128;
/** The longest queue or job name the dead-letter store holds. */
const LONGEST_NAME = 128;
/** The longest search the settings hub takes. */
const LONGEST_SETTINGS_SEARCH = 100;

const RUN_STATUSES = ['RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'SKIPPED_OVERLAP', 'SKIPPED_PAUSED'] as const;
const RUN_TRIGGERS = ['SCHEDULED', 'MANUAL', 'RETRY', 'FAN_OUT'] as const;
const DEAD_LETTER_STATUSES = ['NEW', 'REPLAYED', 'DISCARDED'] as const;

interface PageArgs extends ToolArgs {
	page?: number;
	limit?: number;
}

interface JobListArgs extends ToolArgs {
	paused?: boolean;
	lastStatus?: string;
}

interface JobArgs extends ToolArgs {
	jobId: string;
}

interface JobRunsArgs extends JobArgs, PageArgs {
	status?: string;
	trigger?: string;
	startedAfter?: string;
	startedBefore?: string;
}

interface DeadLetterListArgs extends PageArgs {
	queueName?: string;
	jobName?: string;
	status?: string;
	failedAfter?: string;
	failedBefore?: string;
}

interface DeadLetterArgs extends ToolArgs {
	deadLetterId: string;
}

interface SettingsHubArgs extends ToolArgs {
	q?: string;
}

interface ListPage {
	items?: unknown[];
	total?: number;
}

/** What the jobs list filters read of a job, as the jobs route answers it. */
interface JobRow {
	jobId: string;
	summary: { lastStatus?: string | null } | null;
	control: { paused: boolean };
}

/** The path of one job: a job id is the installation's own name for it, so it is encoded into the path. */
function jobPathOf(jobId: string): string {
	return `${JOBS_PATH}/${encodeURIComponent(jobId)}`;
}

function offsetOf(page: number, limit: number): number {
	return (page - 1) * limit;
}

/** One page of a console list route, which reads `limit` and `offset`, narrowed by `filters`. */
async function readPage(path: string, filters: Record<string, unknown>, args: PageArgs) {
	const { page = 1, limit = DEFAULT_PAGE_SIZE } = args;
	const params = { ...filters, limit, offset: offsetOf(page, limit) };
	const answer = await apiClient.get<ListPage>(path, { params });
	return pageAnswerOf(answer, page, limit);
}

function matchesPause(job: JobRow, paused: boolean | undefined): boolean {
	if (paused === undefined) {
		return true;
	}
	return job.control.paused === paused;
}

function matchesLastStatus(job: JobRow, lastStatus: string | undefined): boolean {
	if (lastStatus === undefined) {
		return true;
	}
	return job.summary?.lastStatus === lastStatus;
}

/** The installation's jobs: the route lists them all, so the filters are applied here. */
async function listJobs({ paused, lastStatus }: JobListArgs) {
	const jobs = await apiClient.get<JobRow[]>(JOBS_PATH);
	const kept = (jobs ?? []).filter((job) => matchesPause(job, paused) && matchesLastStatus(job, lastStatus));
	return { items: kept, total: kept.length };
}

function listJobRuns(args: JobRunsArgs) {
	const { jobId, status, trigger, startedAfter, startedBefore } = args;
	return readPage(`${jobPathOf(jobId)}/runs`, { status, trigger, startedAfter, startedBefore }, args);
}

function listDeadLetters(args: DeadLetterListArgs) {
	const { queueName, jobName, status, failedAfter, failedBefore } = args;
	return readPage(DEAD_LETTERS_PATH, { queueName, jobName, status, failedAfter, failedBefore }, args);
}

function readSettingsHub({ q }: SettingsHubArgs) {
	return apiClient.get(SETTINGS_HUB_PATH, { params: { q } });
}

/** An instant a console route reads as a date. */
function instant(description: string) {
	return z.string().datetime({ offset: true }).describe(description);
}

/** The inputs of a page of a list tool. */
const PAGE_SCHEMA = {
	page: z.number().int().min(1).optional().describe('The page, from 1 (default 1)'),
	limit: z.number().int().min(1).max(100).optional().describe('Rows per page (default 20, at most 100)')
};

const JOB_ID = z
	.string()
	.min(1)
	.max(LONGEST_JOB_ID)
	.describe('The job, by its id, for example a jobId admin_jobs_list answers');

/** Said of every route the operator guard keeps: who reaches it besides the permission. */
const OPERATOR_ONLY =
	'for the operator of the installation (a super admin it names in EVER_OPERATOR_USER_IDS, or the super admin of ' +
	'its only tenant), where FEATURE_ADMIN_CONSOLE is on';

function registerJobListTool(server: McpServer): void {
	registerReadTool<JobListArgs>(server, {
		name: 'admin_jobs_list',
		description:
			"The installation's scheduled jobs, each with its last outcome (last run, status, duration, next run, " +
			'runs and failures over 14 days, failures in a row), its control (paused, schedule override, reason, ' +
			'version) and the run requested and not taken yet, filtered by whether it is paused or by its last ' +
			`status. Reads GET /admin/jobs under ADMIN_JOBS_VIEW, ${OPERATOR_ONLY}.`,
		schema: {
			paused: z.boolean().optional().describe('Only the paused jobs (true) or the running ones (false)'),
			lastStatus: z
				.enum(RUN_STATUSES)
				.optional()
				.describe('Only the jobs whose last run ended so, for example FAILED')
		},
		metadata: { ...ADMIN_CONSOLE, permissions: ['ADMIN_JOBS_VIEW'], route: JOB_LIST },
		read: (args) => explained('Could not list the jobs', () => listJobs(args))
	});
}

function registerJobGetTool(server: McpServer): void {
	registerReadTool<JobArgs>(server, {
		name: 'admin_job_get',
		description:
			'One job with its last outcome, its control (paused, schedule override, reason and the version a change ' +
			'states) and the run requested and not taken yet. Reads GET /admin/jobs/:jobId under ADMIN_JOBS_VIEW, ' +
			`${OPERATOR_ONLY}.`,
		schema: { jobId: JOB_ID },
		metadata: { ...ADMIN_CONSOLE, permissions: ['ADMIN_JOBS_VIEW'], route: JOB },
		read: ({ jobId }) => explained('Could not read the job', () => apiClient.get(jobPathOf(jobId)))
	});
}

function registerJobRunsTool(server: McpServer): void {
	registerReadTool<JobRunsArgs>(server, {
		name: 'admin_job_runs',
		description:
			"A job's run ledger, newest first: each attempt with its trigger, status, attempt count, start, end, " +
			'duration, the process that ran it, its last error and the operator who asked for a manual run, ' +
			'filtered by status, trigger and start, a page at a time. Reads GET /admin/jobs/:jobId/runs under ' +
			`ADMIN_JOBS_VIEW, ${OPERATOR_ONLY}.`,
		schema: {
			jobId: JOB_ID,
			status: z.enum(RUN_STATUSES).optional().describe('One status, for example FAILED'),
			trigger: z.enum(RUN_TRIGGERS).optional().describe('One trigger, for example MANUAL'),
			startedAfter: instant('Runs started at or after, for example 2026-11-30T00:00:00Z').optional(),
			startedBefore: instant('Runs started before, for example 2026-12-01T00:00:00Z').optional(),
			...PAGE_SCHEMA
		},
		metadata: { ...ADMIN_CONSOLE, permissions: ['ADMIN_JOBS_VIEW'], route: JOB_RUNS },
		read: (args) => explained('Could not list the runs of the job', () => listJobRuns(args))
	});
}

function registerDeadLetterListTool(server: McpServer): void {
	registerReadTool<DeadLetterListArgs>(server, {
		name: 'admin_dead_letters',
		description:
			'The dead letters of the installation, the jobs of every tenant that exhausted their attempts, newest ' +
			'failure first: queue, job, status, attempts, failure, last error, payload size, and who replayed or ' +
			'discarded each, filtered by queue, job, status and failure, a page at a time. No payload: ' +
			'admin_dead_letter_get reads one letter with its payload, secrets masked. Reads GET /admin/dead-letters ' +
			`under ADMIN_JOBS_MANAGE, ${OPERATOR_ONLY}.`,
		schema: {
			queueName: z.string().min(1).max(LONGEST_NAME).optional().describe('One queue, for example webhooks'),
			jobName: z.string().min(1).max(LONGEST_NAME).optional().describe('One job name, for example deliver'),
			status: z.enum(DEAD_LETTER_STATUSES).optional().describe('One status, for example NEW'),
			failedAfter: instant('Letters that failed at or after, for example 2026-11-30T00:00:00Z').optional(),
			failedBefore: instant('Letters that failed before, for example 2026-12-01T00:00:00Z').optional(),
			...PAGE_SCHEMA
		},
		metadata: { ...ADMIN_CONSOLE, permissions: ['ADMIN_JOBS_MANAGE'], route: DEAD_LETTER_LIST },
		read: (args) => explained('Could not list the dead letters', () => listDeadLetters(args))
	});
}

function registerDeadLetterGetTool(server: McpServer): void {
	registerReadTool<DeadLetterArgs>(server, {
		name: 'admin_dead_letter_get',
		description:
			'One dead letter with its payload and failure detail, every secret in them masked by the route. Reads ' +
			`GET /admin/dead-letters/:id under ADMIN_JOBS_MANAGE, ${OPERATOR_ONLY}.`,
		schema: {
			deadLetterId: z.string().uuid().describe('The dead letter, for example an id admin_dead_letters answers')
		},
		metadata: { ...ADMIN_CONSOLE, permissions: ['ADMIN_JOBS_MANAGE'], route: DEAD_LETTER },
		read: ({ deadLetterId }) =>
			explained('Could not read the dead letter', () => apiClient.get(`${DEAD_LETTERS_PATH}/${deadLetterId}`))
	});
}

function registerWorkerListTool(server: McpServer): void {
	registerReadTool<ToolArgs>(server, {
		name: 'admin_workers',
		description:
			"The installation's processes, the most recently seen first: kind, release, start, last report, whether " +
			'it is lost (silent for 2 minutes), the jobs it registered and the queues it serves. Reads ' +
			`GET /admin/workers under ADMIN_JOBS_VIEW, ${OPERATOR_ONLY}.`,
		schema: {},
		metadata: { ...ADMIN_CONSOLE, permissions: ['ADMIN_JOBS_VIEW'], route: WORKER_LIST },
		read: () => explained('Could not list the workers', () => apiClient.get(WORKERS_PATH))
	});
}

function registerQueueListTool(server: McpServer): void {
	registerReadTool<ToolArgs>(server, {
		name: 'admin_queues',
		description:
			'How the installation runs its background work (on queues or inline), each queue with its counts ' +
			'(waiting, active, delayed, completed, failed, oldest wait, per minute) and the processes that serve it, ' +
			'and the backlog of the event outbox and of the webhook deliveries. Reads GET /admin/queues under ' +
			`ADMIN_JOBS_VIEW, ${OPERATOR_ONLY}.`,
		schema: {},
		metadata: { ...ADMIN_CONSOLE, permissions: ['ADMIN_JOBS_VIEW'], route: QUEUE_LIST },
		read: () => explained('Could not read the queues', () => apiClient.get(QUEUES_PATH))
	});
}

function registerPluginListTool(server: McpServer): void {
	registerReadTool<ToolArgs>(server, {
		name: 'admin_plugins',
		description:
			'The plugins each live process of the installation loaded, as its last report states them. Reads ' +
			`GET /admin/plugins under ADMIN_JOBS_VIEW, ${OPERATOR_ONLY}.`,
		schema: {},
		metadata: { ...ADMIN_CONSOLE, permissions: ['ADMIN_JOBS_VIEW'], route: PLUGIN_LIST },
		read: () => explained('Could not list the plugins', () => apiClient.get(PLUGINS_PATH))
	});
}

function registerSettingsHubTool(server: McpServer): void {
	registerReadTool<SettingsHubArgs>(server, {
		name: 'admin_settings_hub',
		description:
			'The settings pages the signed-in user may open, by area, each with the settings it holds (names only, ' +
			'never a value), searched by page and setting name. Reads GET /admin/settings-hub, open to every user ' +
			'of a tenant with FEATURE_ADMIN_CONSOLE on: each page is filtered by its own permissions and feature.',
		schema: {
			q: z
				.string()
				.min(1)
				.max(LONGEST_SETTINGS_SEARCH)
				.optional()
				.describe('Words to find in page and setting names, for example invoice; every page when omitted')
		},
		metadata: { ...ADMIN_CONSOLE, permissions: [], route: SETTINGS_HUB },
		read: (args) => explained('Could not read the settings hub', () => readSettingsHub(args))
	});
}

function registerDeploymentSwitchesTool(server: McpServer): void {
	registerReadTool<ToolArgs>(server, {
		name: 'admin_deployment_switches',
		description:
			'The deployment switches of the installation, read-only: each environment variable, how it is set ' +
			'(never its value), whether this process loaded its plugins and whether the feature catalogue holds ' +
			`their features. Reads GET /admin/deployment-switches under TENANT_SETTING, ${OPERATOR_ONLY}.`,
		schema: {},
		metadata: { ...ADMIN_CONSOLE, permissions: ['TENANT_SETTING'], route: DEPLOYMENT_SWITCHES },
		read: () => explained('Could not list the deployment switches', () => apiClient.get(DEPLOYMENT_SWITCHES_PATH))
	});
}

function registerInstallationSettingsTool(server: McpServer): void {
	registerReadTool<ToolArgs>(server, {
		name: 'admin_installation_settings',
		description:
			"The installation's effective configuration: each value with its area, kind, environment variable, " +
			'source (environment, global setting or default) and whether the console may change it. A secret says ' +
			'only whether it is set, never its value. Reads GET /admin/installation/settings under GLOBAL_SETTING, ' +
			`${OPERATOR_ONLY}.`,
		schema: {},
		metadata: { ...ADMIN_CONSOLE, permissions: ['GLOBAL_SETTING'], route: INSTALLATION_SETTINGS },
		read: () =>
			explained('Could not read the installation settings', () => apiClient.get(INSTALLATION_SETTINGS_PATH))
	});
}

/**
 * The administration console tools, over the console routes: each call runs as the signed-in user, under the route's
 * own permission and feature code, and the installation routes for the operator of the installation only. No tool
 * takes a tenant or an organization.
 */
export function registerAdminConsoleTools(server: McpServer): void {
	registerJobListTool(server);
	registerJobGetTool(server);
	registerJobRunsTool(server);
	registerDeadLetterListTool(server);
	registerDeadLetterGetTool(server);
	registerWorkerListTool(server);
	registerQueueListTool(server);
	registerPluginListTool(server);
	registerSettingsHubTool(server);
	registerDeploymentSwitchesTool(server);
	registerInstallationSettingsTool(server);
}
