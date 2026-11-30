import { Between, FindOptionsWhere, MoreThanOrEqual } from 'typeorm';
import { IJobDeadLetterFindInput } from '@gauzy/contracts';
import { JOB_EXECUTION_EPOCH, toJobExecutionInstant } from '../job-execution/job-execution.filter';
import { JobDeadLetter } from './job-dead-letter.entity';

/**
 * Builds the `where` a read of the dead-letter store narrows by, from a caller's filter.
 *
 * A window is expressed with `Between` and `MoreThanOrEqual` rather than with `LessThan`, for the
 * reason the ledger states: the platform's TypeORM-to-MikroORM filter conversion understands a
 * defined set of operators and `lessThan` is not one of them, so it degrades to *no filter* with a
 * warning — turning "what failed in the last hour" into "everything that ever failed" on an
 * installation running the other mapper.
 *
 * The scope is not part of it: the store's own service adds the caller's tenant and organization, and
 * the installation operator's reads add none.
 *
 * @param filter The caller's narrowing.
 * @returns The conditions to merge into a read.
 */
export function jobDeadLetterWhere(filter: IJobDeadLetterFindInput = {}): FindOptionsWhere<JobDeadLetter> {
	const where: FindOptionsWhere<JobDeadLetter> = {};

	if (filter.queueName) {
		where.queueName = filter.queueName;
	}

	if (filter.jobName) {
		where.jobName = filter.jobName;
	}

	if (filter.status) {
		where.status = filter.status;
	}

	const after = toJobExecutionInstant(filter.failedAfter);
	const before = toJobExecutionInstant(filter.failedBefore);

	if (after && before) {
		where.failedAt = Between(after, before);
	} else if (after) {
		where.failedAt = MoreThanOrEqual(after);
	} else if (before) {
		where.failedAt = Between(JOB_EXECUTION_EPOCH, before);
	}

	return where;
}
