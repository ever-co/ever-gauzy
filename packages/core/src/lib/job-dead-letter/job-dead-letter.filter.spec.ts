import { FindOperator } from 'typeorm';
import { DeadLetterStatus } from '@gauzy/contracts';
import { JOB_EXECUTION_EPOCH } from '../job-execution/job-execution.filter';
import { jobDeadLetterWhere } from './job-dead-letter.filter';

const AFTER = new Date('2026-03-01T00:00:00.000Z');
const BEFORE = new Date('2026-03-02T00:00:00.000Z');

/** The operator and the values a window condition was built with. */
function windowOf(condition: unknown): { type: string; value: unknown } {
	const operator = condition as FindOperator<Date>;
	return { type: operator.type, value: operator.value };
}

describe('jobDeadLetterWhere', () => {
	it('narrows by queue, job name and status, and states no scope', () => {
		const where = jobDeadLetterWhere({
			queueName: 'inbox-delivery',
			jobName: 'inbox.deliver',
			status: DeadLetterStatus.NEW
		});

		expect(where).toEqual({ queueName: 'inbox-delivery', jobName: 'inbox.deliver', status: DeadLetterStatus.NEW });
	});

	it('reads a failure window with operators both ORMs translate', () => {
		expect(windowOf(jobDeadLetterWhere({ failedAfter: AFTER, failedBefore: BEFORE }).failedAt)).toEqual({
			type: 'between',
			value: [AFTER, BEFORE]
		});
		expect(windowOf(jobDeadLetterWhere({ failedAfter: AFTER }).failedAt)).toEqual({
			type: 'moreThanOrEqual',
			value: AFTER
		});
		expect(windowOf(jobDeadLetterWhere({ failedBefore: BEFORE }).failedAt)).toEqual({
			type: 'between',
			value: [JOB_EXECUTION_EPOCH, BEFORE]
		});
	});

	it('leaves out a filter nobody stated, and an instant that is not one', () => {
		expect(jobDeadLetterWhere()).toEqual({});
		expect(jobDeadLetterWhere({ failedAfter: 'not a date' as unknown as Date })).toEqual({});
	});
});
