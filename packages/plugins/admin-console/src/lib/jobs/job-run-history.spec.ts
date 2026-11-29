import { JobExecutionStatus, JobTrigger } from '@gauzy/contracts';
import { consecutiveFailedRuns, failedRunsOf } from './job-run-history';

const { SUCCEEDED, FAILED, CANCELLED, RUNNING } = JobExecutionStatus;
const { SCHEDULED, MANUAL, RETRY } = JobTrigger;

function attempt(status: JobExecutionStatus, trigger: JobTrigger = SCHEDULED) {
	return { status, trigger };
}

describe('failedRunsOf', () => {
	it('counts a run that failed on every attempt once', () => {
		// attempt 1 failed, retry 2 failed, retry 3 failed
		expect(failedRunsOf(3, 2)).toBe(1);
	});

	it('counts no failure for a run a retry saved', () => {
		// attempt 1 failed, retry 2 failed, retry 3 succeeded
		expect(failedRunsOf(2, 2)).toBe(0);
	});

	it('never answers below zero, when the period cuts a run in two', () => {
		expect(failedRunsOf(0, 1)).toBe(0);
	});
});

describe('consecutiveFailedRuns', () => {
	it('counts the failed runs since the last success, each once whatever its retries', () => {
		const attempts = [
			attempt(FAILED, RETRY),
			attempt(FAILED),
			attempt(FAILED, MANUAL),
			attempt(FAILED, RETRY),
			attempt(FAILED),
			attempt(SUCCEEDED),
			attempt(FAILED)
		];

		expect(consecutiveFailedRuns(attempts)).toBe(3);
	});

	it('answers zero when the last run succeeded after a failed attempt', () => {
		expect(consecutiveFailedRuns([attempt(SUCCEEDED, RETRY), attempt(FAILED), attempt(FAILED)])).toBe(0);
	});

	it('neither counts nor stops at a run in flight or cancelled', () => {
		const attempts = [
			attempt(RUNNING, RETRY),
			attempt(FAILED),
			attempt(CANCELLED),
			attempt(FAILED),
			attempt(SUCCEEDED)
		];

		expect(consecutiveFailedRuns(attempts)).toBe(1);
	});

	it('answers zero for a job that has not run', () => {
		expect(consecutiveFailedRuns([])).toBe(0);
	});
});
