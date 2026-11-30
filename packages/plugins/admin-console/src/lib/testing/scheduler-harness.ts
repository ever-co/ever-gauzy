import { IJobExecution, JobExecutionStatus, JobTrigger } from '@gauzy/contracts';
import { SchedulerRunRecorder, SchedulerService } from '@gauzy/scheduler';
import {
	DiscoveredScheduledJob,
	ResolvedScheduledJobOptions
} from '@gauzy/scheduler/src/lib/interfaces/discovered-scheduled-job.interface';
import { ResolvedSchedulerModuleOptions } from '@gauzy/scheduler/src/lib/interfaces/scheduler-module-options.interface';
import { SchedulerJobRunnerService } from '@gauzy/scheduler/src/lib/services/scheduler-job-runner.service';
import { InMemoryTypeOrmRepository } from './in-memory-typeorm.repository';

/** A job as the scheduler's discovery registers it, with a handler the case controls. */
export function scheduledJob(
	id: string,
	handler: () => Promise<unknown> = async () => undefined,
	overrides: Partial<ResolvedScheduledJobOptions> = {}
): DiscoveredScheduledJob {
	return {
		id,
		providerName: 'AcmeScheduler',
		methodName: 'run',
		options: {
			enabled: true,
			runOnStart: false,
			preventOverlap: true,
			retries: 0,
			retryDelayMs: 0,
			maxRandomDelayMs: 0,
			cron: '0 * * * * *',
			...overrides
		},
		handler
	};
}

/**
 * The run ledger as the worker's ledger adapter writes it, over an in-memory table: one live run per job across the
 * installation (a second open is refused, as the ledger refuses it), a closing write, and a skipped tick written as
 * a row with no node, `SKIPPED_PAUSED` for a paused job.
 */
export function ledgerRecorder(ledger: InMemoryTypeOrmRepository<IJobExecution>, nodeId: string): SchedulerRunRecorder {
	return {
		beginRun: async (run) => {
			const live = ledger.rows.some(
				(row) => row.jobId === run.jobId && row.status === JobExecutionStatus.RUNNING
			);
			if (live) {
				return null;
			}
			const [opened] = ledger.seed({
				jobId: run.jobId,
				jobName: run.jobName,
				trigger: run.trigger as JobTrigger,
				status: JobExecutionStatus.RUNNING,
				attemptCount: run.attemptCount,
				startedAt: new Date(),
				nodeId,
				tenantId: null
			});
			return { id: String(opened.id) };
		},
		finishRun: async (handle, outcome) => {
			await ledger.update(
				{ id: handle.id },
				{ status: outcome.status, finishedAt: outcome.finishedAt, durationMs: outcome.durationMs }
			);
		},
		recordSkippedOverlap: async (skip) => {
			const observedAt = new Date();
			let status = JobExecutionStatus.SKIPPED_OVERLAP;
			if (skip.cause === 'PAUSED') {
				status = JobExecutionStatus.SKIPPED_PAUSED;
			}
			ledger.seed({
				jobId: skip.jobId,
				jobName: skip.jobName,
				trigger: skip.trigger as JobTrigger,
				status,
				attemptCount: skip.attemptCount,
				startedAt: observedAt,
				finishedAt: observedAt,
				lastError: skip.reason,
				nodeId: null,
				tenantId: null
			});
		}
	};
}

/**
 * One process's scheduler, the real service and runner over the jobs stated, recording into the ledger given.
 *
 * @param jobs The jobs its discovery registered.
 * @param ledger The installation's ledger table.
 * @param nodeId The name the process records its runs with.
 * @param enabled Whether its scheduler root is enabled, as in the worker.
 */
export function processScheduler(
	jobs: DiscoveredScheduledJob[],
	ledger: InMemoryTypeOrmRepository<IJobExecution>,
	nodeId: string,
	enabled = true
): SchedulerService {
	const moduleOptions = {
		enabled,
		enableQueueing: false,
		defaultQueueName: 'worker-default',
		logRegisteredJobs: false,
		defaultJobOptions: { enabled: true, preventOverlap: true, retries: 0, retryDelayMs: 0, maxRandomDelayMs: 0 }
	} as ResolvedSchedulerModuleOptions;
	const queueService = { enqueue: async () => undefined } as never;
	const registered = new Map(jobs.map((job) => [job.id, job]));
	const registry = { getAll: () => [...registered.values()], getById: (id: string) => registered.get(id) };
	const runner = new SchedulerJobRunnerService(moduleOptions, queueService);
	const scheduler = new SchedulerService(registry as never, runner, queueService);
	scheduler.attachRunRecorder(ledgerRecorder(ledger, nodeId));
	return scheduler;
}

/** The runner of a scheduler built by {@link processScheduler}, to tick a job as its timer does. */
export function runnerOf(scheduler: SchedulerService): SchedulerJobRunnerService {
	return Reflect.get(scheduler, 'jobRunner') as SchedulerJobRunnerService;
}
