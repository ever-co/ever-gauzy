import { Injectable } from '@nestjs/common';
import { FindOptionsOrder, FindOptionsWhere, In, MoreThanOrEqual } from 'typeorm';
import { IJobExecution, IPagination, JobExecutionStatus, JobTrigger } from '@gauzy/contracts';
import {
	CrudService,
	JobExecution,
	JobExecutionService,
	jobExecutionWhere,
	MikroOrmJobExecutionRepository,
	TypeOrmJobExecutionRepository
} from '@gauzy/core';
import { IAdminJobRun, IAdminJobRunsFilter } from './admin-jobs.types';
import { ATTEMPT_STATUSES, FINISHED_STATUSES, FIRST_ATTEMPT_TRIGGERS } from './job-run-history';

const NEWEST_FIRST = { startedAt: 'DESC' } as FindOptionsOrder<JobExecution>;

/** A page size inside the ledger's own bounds. */
function pageSizeOf(limit?: number): number {
	const stated = Number.isFinite(limit) && limit > 0;
	if (!stated) {
		return JobExecutionService.DEFAULT_PAGE_SIZE;
	}
	return Math.min(Math.floor(limit), JobExecutionService.MAX_PAGE_SIZE);
}

function offsetOf(offset?: number): number {
	const stated = Number.isFinite(offset) && offset > 0;
	if (!stated) {
		return 0;
	}
	return Math.floor(offset);
}

/** A ledger row without its scope columns. */
export function toAdminJobRun(row: IJobExecution): IAdminJobRun {
	return {
		id: row.id,
		jobId: row.jobId,
		jobName: row.jobName,
		trigger: row.trigger,
		status: row.status,
		attemptCount: row.attemptCount,
		startedAt: row.startedAt,
		finishedAt: row.finishedAt,
		durationMs: row.durationMs,
		nodeId: row.nodeId,
		lastError: row.lastError,
		metadata: row.metadata
	};
}

/**
 * The operator's reads of the run ledger.
 *
 * Across the installation, on purpose: the ledger's own service scopes every read to the caller's tenant, while
 * the scheduler writes its rows with no tenant, so read through it a page of the operator would hold none of them.
 * These reads state no scope and serve only the installation routes, which the operator guard keeps for the
 * operator. They go through the ledger's repositories, as its module provides them for such a read.
 */
@Injectable()
export class AdminJobLedgerService extends CrudService<JobExecution> {
	constructor(
		readonly typeOrmJobExecutionRepository: TypeOrmJobExecutionRepository,
		readonly mikroOrmJobExecutionRepository: MikroOrmJobExecutionRepository
	) {
		super(typeOrmJobExecutionRepository, mikroOrmJobExecutionRepository);
	}

	/**
	 * A page of a job's attempts, newest first.
	 *
	 * @param jobId The job.
	 * @param filter Optional narrowing by status, trigger and start.
	 * @returns The page and the total the filter selects.
	 */
	async paginateRuns(jobId: string, filter: IAdminJobRunsFilter = {}): Promise<IPagination<IAdminJobRun>> {
		const where = jobExecutionWhere({ ...filter, jobId });
		const rows = await this.find({
			where,
			order: NEWEST_FIRST,
			take: pageSizeOf(filter.limit),
			skip: offsetOf(filter.offset)
		});
		const total = await this.count({ where });
		return { items: rows.map(toAdminJobRun), total };
	}

	/** Whether the ledger holds any row of the job. */
	async hasRuns(jobId: string): Promise<boolean> {
		const rows = await this.find({ where: { jobId }, take: 1 });
		return rows.length > 0;
	}

	/** The job's newest attempt, running or ended, skipped ticks aside. */
	async findLatestAttempt(jobId: string): Promise<IJobExecution | null> {
		const [latest] = await this.listRecentAttempts(jobId, 1);
		return latest ?? null;
	}

	/**
	 * The job's latest attempts, newest first, skipped ticks aside.
	 *
	 * @param jobId The job.
	 * @param limit How many attempts to read.
	 */
	async listRecentAttempts(jobId: string, limit: number): Promise<IJobExecution[]> {
		return this.find({
			where: { jobId, status: In([...ATTEMPT_STATUSES]) },
			order: NEWEST_FIRST,
			take: limit
		});
	}

	/** The job's runs that finished their first attempt since the instant: each run counted once. */
	async countRunsSince(jobId: string, since: Date): Promise<number> {
		return this.countSince(jobId, since, {
			status: In([...FINISHED_STATUSES]),
			trigger: In([...FIRST_ATTEMPT_TRIGGERS])
		});
	}

	/** The job's attempts that failed since the instant. */
	async countFailedAttemptsSince(jobId: string, since: Date): Promise<number> {
		return this.countSince(jobId, since, { status: JobExecutionStatus.FAILED });
	}

	/** The job's retries that ran, or are running, since the instant. */
	async countRetriesSince(jobId: string, since: Date): Promise<number> {
		return this.countSince(jobId, since, { status: In([...ATTEMPT_STATUSES]), trigger: JobTrigger.RETRY });
	}

	/**
	 * The job's run in flight, when there is one.
	 *
	 * A `RUNNING` row older than the ledger's staleness window is a run whose process is gone: the ledger closes it as
	 * interrupted when the job next starts, so it does not count as live here either.
	 *
	 * @param jobId The job.
	 * @param now The instant the staleness window ends at.
	 */
	async findLiveRun(jobId: string, now: Date): Promise<IJobExecution | null> {
		const freshSince = new Date(now.getTime() - JobExecutionService.STALE_RUN_TTL_MS);
		const [live] = await this.find({
			where: { jobId, status: JobExecutionStatus.RUNNING, startedAt: MoreThanOrEqual(freshSince) },
			order: NEWEST_FIRST,
			take: 1
		});
		return live ?? null;
	}

	private async countSince(jobId: string, since: Date, narrowing: FindOptionsWhere<JobExecution>): Promise<number> {
		return this.count({ where: { jobId, startedAt: MoreThanOrEqual(since), ...narrowing } });
	}
}
