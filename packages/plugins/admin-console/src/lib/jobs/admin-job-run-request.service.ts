import { HttpStatus, Injectable } from '@nestjs/common';
import { FindOptionsOrder, IsNull } from 'typeorm';
import { AdminJobRunRequestStatus, ID } from '@gauzy/contracts';
import { ApiErrorCode, ApiException, CrudService } from '@gauzy/core';
import { AdminJobLedgerService } from './admin-job-ledger.service';
import { AdminJobRunRequest } from './admin-job-run-request.entity';
import { IAdminJobRunRequestView } from './admin-jobs.types';
import { MikroOrmAdminJobRunRequestRepository } from './repository/mikro-orm-admin-job-run-request.repository';
import { TypeOrmAdminJobRunRequestRepository } from './repository/type-orm-admin-job-run-request.repository';

const OLDEST_FIRST = { createdAt: 'ASC', id: 'ASC' } as FindOptionsOrder<AdminJobRunRequest>;

function runInFlight(jobId: string, executionId: ID): ApiException {
	return new ApiException(
		HttpStatus.CONFLICT,
		ApiErrorCode.JOB_EXECUTION_ALREADY_RUNNING,
		`Job "${jobId}" is running now as run ${executionId}: wait for it to finish before you run it again.`,
		{ executionId }
	);
}

function runAlreadyRequested(jobId: string, runRequestId: ID): ApiException {
	return new ApiException(
		HttpStatus.CONFLICT,
		ApiErrorCode.JOB_EXECUTION_ALREADY_RUNNING,
		`A run of job "${jobId}" is already requested and waits for the process that holds the job.`,
		{ runRequestId }
	);
}

/** A stored request in the shape the jobs pages read. */
export function toAdminJobRunRequestView(row: AdminJobRunRequest): IAdminJobRunRequestView {
	return {
		id: row.id,
		jobId: row.jobId,
		status: row.status,
		requestedById: row.requestedById ?? null,
		takenByNode: row.takenByNode ?? null,
		executionId: row.executionId ?? null,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt
	};
}

/**
 * The operators' requests to run a job now. A request is written `PENDING`; the process that holds the job takes
 * it and runs the job with the trigger "manual" and the operator's name.
 *
 * A job runs once at a time: a request is refused with 409 while a run of the job is in flight or another request
 * of it waits. Two requests written at once are both checked after they are written, and the later one is refused,
 * so one run is requested.
 *
 * The request rows are the installation's: no tenant, no organization, read only through the operator's routes.
 */
@Injectable()
export class AdminJobRunRequestService extends CrudService<AdminJobRunRequest> {
	constructor(
		readonly typeOrmAdminJobRunRequestRepository: TypeOrmAdminJobRunRequestRepository,
		readonly mikroOrmAdminJobRunRequestRepository: MikroOrmAdminJobRunRequestRepository,
		private readonly ledger: AdminJobLedgerService
	) {
		super(typeOrmAdminJobRunRequestRepository, mikroOrmAdminJobRunRequestRepository);
	}

	/** Every request no process has taken yet, oldest first. */
	async listPending(): Promise<IAdminJobRunRequestView[]> {
		const rows = await this.find({
			where: { status: AdminJobRunRequestStatus.PENDING, tenantId: IsNull() },
			order: OLDEST_FIRST
		});
		return rows.map(toAdminJobRunRequestView);
	}

	/** The job's request no process has taken yet, when there is one. */
	async findPending(jobId: string): Promise<IAdminJobRunRequestView | null> {
		const [oldest] = await this.findPendingRows(jobId);
		if (!oldest) {
			return null;
		}
		return toAdminJobRunRequestView(oldest);
	}

	/**
	 * Asks for a run of the job now.
	 *
	 * @param jobId The job.
	 * @param requestedById Who asks.
	 * @param now The instant the ledger's staleness window ends at.
	 * @returns The request, `PENDING`.
	 * @throws ApiException 409 `JOB_EXECUTION_ALREADY_RUNNING` while a run of the job is in flight or another request
	 * of it waits.
	 */
	async request(jobId: string, requestedById: ID | null, now: Date = new Date()): Promise<IAdminJobRunRequestView> {
		await this.assertNothingLive(jobId, now);
		const written = await this.create({
			jobId,
			requestedById,
			status: AdminJobRunRequestStatus.PENDING,
			tenantId: null,
			organizationId: null
		});
		await this.keepOnlyOldestPending(jobId, written.id);
		return toAdminJobRunRequestView(written);
	}

	private async assertNothingLive(jobId: string, now: Date): Promise<void> {
		const live = await this.ledger.findLiveRun(jobId, now);
		if (live) {
			throw runInFlight(jobId, live.id);
		}
		const [waiting] = await this.findPendingRows(jobId);
		if (waiting) {
			throw runAlreadyRequested(jobId, waiting.id);
		}
	}

	/** Refuses the request just written when an older one of the same job was written at the same time. */
	private async keepOnlyOldestPending(jobId: string, writtenId: ID): Promise<void> {
		const [oldest] = await this.findPendingRows(jobId);
		const isOldest = oldest?.id === writtenId;
		if (isOldest) {
			return;
		}
		await this.update(
			{ id: writtenId, status: AdminJobRunRequestStatus.PENDING },
			{ status: AdminJobRunRequestStatus.REFUSED }
		);
		throw runAlreadyRequested(jobId, oldest.id);
	}

	private async findPendingRows(jobId: string): Promise<AdminJobRunRequest[]> {
		return this.find({
			where: { jobId, status: AdminJobRunRequestStatus.PENDING, tenantId: IsNull() },
			order: OLDEST_FIRST
		});
	}
}
