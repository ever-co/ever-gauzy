import { Inject, Injectable, Logger } from '@nestjs/common';
import { AdminJobRunRequestStatus } from '@gauzy/contracts';
import { SchedulerJobDescriptor, SchedulerRunOptions, SchedulerService } from '@gauzy/scheduler';
import { AdminJobLedgerService } from '../jobs/admin-job-ledger.service';
import { AdminJobRunRequestService } from '../jobs/admin-job-run-request.service';
import { IAdminJobRunRequestOutcome, IAdminJobRunRequestView } from '../jobs/admin-jobs.types';
import { ADMIN_CONSOLE_NODE_ID } from './admin-console-node';
import { messageOf } from './repeating-pass';

/** The jobs this process can run now: registered here, enabled, and not running. */
function runnableJobIds(jobs: SchedulerJobDescriptor[]): Set<string> {
	const runnable = jobs.filter((job) => job.enabled && !job.running);
	return new Set(runnable.map((job) => job.id));
}

/** The run an operator's request asks for: a manual run, naming the operator when the request does. */
function runOptionsOf(request: IAdminJobRunRequestView): SchedulerRunOptions {
	if (request.requestedById) {
		return { trigger: 'MANUAL', requestedBy: request.requestedById };
	}
	return { trigger: 'MANUAL' };
}

/**
 * Takes the operators' pending run requests of the jobs this process holds, and runs each once.
 *
 * Every ten seconds a pass reads the pending requests and takes those of jobs registered and enabled here, in a
 * process whose scheduler runs jobs. Taking is one conditional write, so of several worker nodes exactly one takes a
 * request. A job running in this process is left pending for a later pass, so its request runs after the run in
 * flight. The run is the scheduler's own `triggerNow` with the trigger "manual" and the operator as requester, so it
 * goes through the job gate and the run ledger like any other run, and the pass does not wait for it.
 *
 * Once the run is over, the request records it: `DONE` with the ledger row of its first attempt, whatever its
 * outcome, or `REFUSED` with the ledger's skipped tick when another run held the job. A run the ledger could not
 * record leaves the request `TAKEN`, and the log says so.
 */
@Injectable()
export class AdminRunRequestTaker {
	private readonly logger = new Logger(AdminRunRequestTaker.name);
	private readonly runs = new Set<Promise<void>>();

	constructor(
		private readonly scheduler: SchedulerService,
		private readonly requests: AdminJobRunRequestService,
		private readonly ledger: AdminJobLedgerService,
		@Inject(ADMIN_CONSOLE_NODE_ID) private readonly nodeId: string
	) {}

	/** One pass: takes the pending requests this process can run now and starts their runs. */
	async takePending(): Promise<void> {
		if (!this.scheduler.isEnabled()) {
			return;
		}
		const runnable = runnableJobIds(this.scheduler.listJobs());
		if (runnable.size === 0) {
			return;
		}
		const pending = await this.requests.listPending();
		for (const request of pending) {
			if (runnable.has(request.jobId)) {
				await this.takeAndStart(request);
			}
		}
	}

	/** Resolves once every run this taker started has recorded its request. */
	async idle(): Promise<void> {
		await Promise.all([...this.runs]);
	}

	private async takeAndStart(request: IAdminJobRunRequestView): Promise<void> {
		const takenAt = new Date();
		const taken = await this.requests.take(request.id, this.nodeId);
		if (!taken) {
			return;
		}
		this.logger.log(`Running "${request.jobId}" now, as run request ${request.id} asks.`);
		this.track(this.runAndSettle(request, takenAt));
	}

	private track(run: Promise<void>): void {
		this.runs.add(run);
		void run.finally(() => this.runs.delete(run));
	}

	private async runAndSettle(request: IAdminJobRunRequestView, takenAt: Date): Promise<void> {
		try {
			await this.scheduler.triggerNow(request.jobId, runOptionsOf(request));
		} catch {
			// The run's own failure: the scheduler logged it and the ledger holds it, so the request records it below.
		}
		try {
			await this.settle(request, takenAt);
		} catch (error) {
			this.logger.warn(
				`Run request ${request.id} of "${request.jobId}" ran, but stays taken: ${messageOf(error)}`
			);
		}
	}

	private async settle(request: IAdminJobRunRequestView, takenAt: Date): Promise<void> {
		const outcome = await this.outcomeOf(request.jobId, takenAt);
		if (!outcome) {
			this.logger.warn(
				`Run request ${request.id} of "${request.jobId}" has no run in the ledger, so it stays taken.`
			);
			return;
		}
		await this.requests.settle(request.id, outcome);
	}

	private async outcomeOf(jobId: string, takenAt: Date): Promise<IAdminJobRunRequestOutcome | null> {
		const run = await this.ledger.findManualRunSince(jobId, this.nodeId, takenAt);
		if (run) {
			return { status: AdminJobRunRequestStatus.DONE, executionId: run.id };
		}
		const refusal = await this.ledger.findManualSkipSince(jobId, takenAt);
		if (refusal) {
			return { status: AdminJobRunRequestStatus.REFUSED, executionId: refusal.id };
		}
		return null;
	}
}
