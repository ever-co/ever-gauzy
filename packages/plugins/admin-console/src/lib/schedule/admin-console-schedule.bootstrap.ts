import { Injectable, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { SchedulerService } from '@gauzy/scheduler';
import { AdminJobGate } from './admin-job-gate';
import { AdminJobSummaryRefresher } from './admin-job-summary-refresher';
import { AdminRunRequestTaker } from './admin-run-request-taker';
import { AdminWorkerHeartbeatWriter } from './admin-worker-heartbeat-writer';
import { RepeatingPass } from './repeating-pass';

/** How often the pauses are read, the run requests taken and the summaries of finished runs rebuilt. */
export const ADMIN_CONSOLE_POLL_MS = 10_000;

/** How often this worker reports itself. */
export const ADMIN_CONSOLE_HEARTBEAT_MS = 30_000;

/** How often every job summary is rebuilt from the ledger. */
export const ADMIN_CONSOLE_SUMMARY_SWEEP_MS = 60 * 60_000;

/**
 * The console's worker half, wired into this process's scheduler.
 *
 * The job gate is attached when the module starts, before the scheduler's start-up pass, and the runs it is asked
 * about wait for the first read of the pauses. The passes start once the application is up: the pauses, the run
 * requests and the summaries of finished runs every ten seconds, the heartbeat every thirty seconds, every summary
 * hourly; the heartbeat and the summary sweep also run once at start. Each pass runs on its own timer and logs its
 * own failures, so none of them stops, holds or changes a job's run.
 */
@Injectable()
export class AdminConsoleScheduleBootstrap implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
	private readonly controls: RepeatingPass;
	private readonly heartbeat: RepeatingPass;
	private readonly summarySweep: RepeatingPass;
	private readonly passes: RepeatingPass[];

	constructor(
		private readonly scheduler: SchedulerService,
		private readonly gate: AdminJobGate,
		private readonly refresher: AdminJobSummaryRefresher,
		taker: AdminRunRequestTaker,
		heartbeatWriter: AdminWorkerHeartbeatWriter
	) {
		this.controls = new RepeatingPass('job controls', ADMIN_CONSOLE_POLL_MS, () => gate.refresh());
		this.heartbeat = new RepeatingPass('heartbeat', ADMIN_CONSOLE_HEARTBEAT_MS, () => heartbeatWriter.beat());
		this.summarySweep = new RepeatingPass('job summary sweep', ADMIN_CONSOLE_SUMMARY_SWEEP_MS, () =>
			refresher.refreshAll()
		);
		this.passes = [
			this.controls,
			new RepeatingPass('run requests', ADMIN_CONSOLE_POLL_MS, () => taker.takePending()),
			new RepeatingPass('job summaries', ADMIN_CONSOLE_POLL_MS, () => refresher.refreshRan()),
			this.heartbeat,
			this.summarySweep
		];
	}

	/** Attaches the job gate, holding the runs it is asked about until the first read of the pauses ends. */
	onModuleInit(): void {
		this.gate.onRun((jobId) => this.refresher.noteRun(jobId));
		this.gate.holdRunsUntil(this.controls.runOnce());
		this.scheduler.attachJobGate(this.gate);
	}

	/** Starts every pass, and reports this worker and rebuilds the summaries once now. */
	onApplicationBootstrap(): void {
		for (const pass of this.passes) {
			pass.start();
		}
		void this.heartbeat.runOnce();
		void this.summarySweep.runOnce();
	}

	/** Detaches the gate, so every job runs as without the console, and stops the passes. */
	async onModuleDestroy(): Promise<void> {
		this.scheduler.attachJobGate(null);
		await Promise.all(this.passes.map((pass) => pass.stop()));
	}
}
