import { Logger } from '@nestjs/common';

/**
 * One of the console's background passes in a process: a heartbeat, the run request taker, a summary refresh.
 *
 * It runs on a timer of its own, never as a scheduled job, so it is not in the job ledger, cannot be paused, and
 * never holds a job's tick. One pass runs at a time; a tick that comes while one is running is left out. A pass
 * that fails is logged and runs again on the next tick: the first failure, and each new one, as a warning, its
 * repeats at debug level, and the first success after them as a recovery, so a table that is not there yet does not
 * flood the log every few seconds.
 */
export class RepeatingPass {
	private readonly logger: Logger;
	private timer?: ReturnType<typeof setInterval>;
	private running?: Promise<void>;
	private lastFailure: string | null = null;

	/**
	 * @param name What the pass does, as the log names it.
	 * @param periodMs How often it runs.
	 * @param pass The work of one pass.
	 */
	constructor(
		private readonly name: string,
		private readonly periodMs: number,
		private readonly pass: () => Promise<unknown>
	) {
		this.logger = new Logger(`AdminConsole ${name}`);
	}

	/** Starts the timer. The process's exit is never held by it. */
	start(): void {
		if (this.timer) {
			return;
		}
		this.timer = setInterval(() => void this.runOnce(), this.periodMs);
		this.timer.unref?.();
	}

	/** Stops the timer and waits for a pass in progress. */
	async stop(): Promise<void> {
		clearInterval(this.timer);
		this.timer = undefined;
		await this.running;
	}

	/**
	 * Runs one pass now, unless one is running.
	 *
	 * @returns When that pass is over. It never rejects: a failure is logged.
	 */
	runOnce(): Promise<void> {
		if (this.running) {
			return this.running;
		}
		this.running = this.passLogged().finally(() => {
			this.running = undefined;
		});
		return this.running;
	}

	private async passLogged(): Promise<void> {
		try {
			await this.pass();
			this.noteSuccess();
		} catch (error) {
			this.noteFailure(error);
		}
	}

	private noteSuccess(): void {
		if (this.lastFailure === null) {
			return;
		}
		this.lastFailure = null;
		this.logger.log(`The ${this.name} pass runs again.`);
	}

	private noteFailure(error: unknown): void {
		const message = messageOf(error);
		const isRepeat = message === this.lastFailure;
		this.lastFailure = message;
		if (isRepeat) {
			this.logger.debug(`The ${this.name} pass failed again: ${message}`);
			return;
		}
		this.logger.warn(`The ${this.name} pass failed and runs again in ${this.periodMs} ms: ${message}`);
	}
}

/** A failure as one line of text. */
export function messageOf(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}
	return String(error);
}
