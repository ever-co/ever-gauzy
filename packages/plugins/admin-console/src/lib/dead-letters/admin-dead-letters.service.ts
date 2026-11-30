import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { DeadLetterStatus, ID, IPagination } from '@gauzy/contracts';
import {
	ApiErrorCode,
	ApiException,
	assembleBulkResult,
	BulkFailure,
	BulkItemResult,
	BulkResult,
	JobDeadLetter,
	jobDeadLetterJsonObject
} from '@gauzy/core';
import { SchedulerQueueService } from '@gauzy/scheduler';
import { AdminDeadLetterStoreService } from './admin-dead-letter-store.service';
import { IAdminDeadLetter, IAdminDeadLetterDetail, IAdminDeadLettersFilter } from './admin-dead-letters.types';
import { maskDeadLetterJson, payloadSizeOf } from './dead-letter-mask';

/** The resource a replay or a discard reports each letter it changed as. */
const DEAD_LETTER_RESOURCE = 'job_dead_letter';

/** A letter one replay or discard could not act on, with the status the same letter would answer alone. */
interface IDeadLetterRefusal {
	status: number;
	failure: BulkFailure;
}

/** What became of one letter of a selection: changed, or refused. */
interface IDeadLetterOutcome {
	applied?: BulkItemResult;
	refusal?: IDeadLetterRefusal;
}

/**
 * The id a replay gives the job it puts back on the queue. It is the same for every replay of one letter, so a queue
 * that already holds it takes it once more only after it has let go of the first.
 *
 * @param deadLetterId The letter.
 */
export function replayJobIdOf(deadLetterId: ID): string {
	return `dead-letter-replay-${deadLetterId}`;
}

/** One letter of a selection: its id as the store holds it, and where the request first named it. */
interface ISelectedLetter {
	index: number;
	id: ID;
}

/**
 * A letter id as the store holds it: trimmed and in lower case. Ids are written in lower case, PostgreSQL answers a
 * uuid in lower case whatever the case it was asked with, and SQLite compares text case by case, so an id selected in
 * upper case would otherwise match no row, or a row the selection could not find again.
 *
 * @param id The id as the request states it.
 */
export function letterIdOf(id: ID): ID {
	return String(id ?? '')
		.trim()
		.toLowerCase();
}

/** What a selection asks for: each letter once, and every later mention of a letter it already named. */
interface ISelection {
	/** How many ids the request carried, repeats included. */
	total: number;
	/** Each letter once, at the request position of its first mention. */
	letters: ISelectedLetter[];
	/** A later mention of a letter, refused so that the letter changes once and the request still counts it. */
	repeats: IDeadLetterOutcome[];
}

/**
 * The letters a selection names, each once in the order of their first mention, and its repeats.
 *
 * @param ids The ids as the request states them.
 */
function selectionOf(ids: ID[]): ISelection {
	const firstIndexById = new Map<ID, number>();
	const repeats: IDeadLetterOutcome[] = [];
	for (const [index, statedId] of ids.entries()) {
		const id = letterIdOf(statedId);
		const firstIndex = firstIndexById.get(id);
		if (firstIndex === undefined) {
			firstIndexById.set(id, index);
			continue;
		}
		repeats.push(repeated(index, id, firstIndex));
	}
	const letters = [...firstIndexById].map(([id, index]) => ({ index, id }));
	return { total: ids.length, letters, repeats };
}

function textOf(value: unknown): string | null {
	if (typeof value === 'string') {
		return value;
	}
	return null;
}

/** A stored letter as the dead-letters page lists it, without its payload. */
export function toAdminDeadLetter(row: JobDeadLetter): IAdminDeadLetter {
	const metadata = jobDeadLetterJsonObject(row.metadata);
	return {
		id: row.id,
		tenantId: row.tenantId ?? null,
		organizationId: row.organizationId ?? null,
		queueName: row.queueName,
		jobId: row.jobId ?? null,
		jobName: row.jobName,
		status: row.status,
		attemptCount: row.attemptCount,
		failedAt: row.failedAt,
		lastError: row.lastError ?? null,
		payloadSize: payloadSizeOf(row.payload),
		replayedAt: row.replayedAt ?? null,
		replayedByUserId: row.replayedByUserId ?? null,
		replayedJobId: textOf(metadata.replayedJobId),
		discardedAt: row.discardedAt ?? null,
		discardedReason: row.discardedReason ?? null,
		discardedByUserId: textOf(metadata.discardedByUserId)
	};
}

/** A stored letter with its payload and failure detail, every secret in them masked. */
export function toAdminDeadLetterDetail(row: JobDeadLetter): IAdminDeadLetterDetail {
	return {
		...toAdminDeadLetter(row),
		payload: maskDeadLetterJson(row.payload),
		metadata: maskDeadLetterJson(row.metadata)
	};
}

function refused(
	index: number,
	id: ID,
	status: number,
	code: ApiErrorCode,
	message: string,
	details?: Record<string, unknown>
): IDeadLetterOutcome {
	return { refusal: { status, failure: { index, id, code, message, details } } };
}

function repeated(index: number, id: ID, firstIndex: number): IDeadLetterOutcome {
	return refused(
		index,
		id,
		HttpStatus.BAD_REQUEST,
		ApiErrorCode.VALIDATION_FAILED,
		`Dead letter ${id} is already selected at position ${firstIndex}: each letter is acted on once.`,
		{ field: 'ids', firstIndex }
	);
}

function applied(index: number, id: ID): IDeadLetterOutcome {
	return { applied: { index, id, resource: DEAD_LETTER_RESOURCE } };
}

function notFound(index: number, id: ID): IDeadLetterOutcome {
	return refused(index, id, HttpStatus.NOT_FOUND, ApiErrorCode.JOB_DEAD_LETTER_NOT_FOUND, `No dead letter ${id}.`);
}

function alreadyHandled(index: number, deadLetter: JobDeadLetter): IDeadLetterOutcome {
	return refused(
		index,
		deadLetter.id,
		HttpStatus.CONFLICT,
		ApiErrorCode.JOB_DEAD_LETTER_STATE_INVALID,
		`Dead letter ${deadLetter.id} is already ${deadLetter.status}: a letter is replayed or discarded once.`
	);
}

function handledMeanwhile(index: number, id: ID): IDeadLetterOutcome {
	return refused(
		index,
		id,
		HttpStatus.CONFLICT,
		ApiErrorCode.JOB_DEAD_LETTER_STATE_INVALID,
		`Dead letter ${id} was replayed or discarded by someone else just now: reload it to see who.`
	);
}

function withoutPayload(index: number, id: ID): IDeadLetterOutcome {
	return refused(
		index,
		id,
		HttpStatus.CONFLICT,
		ApiErrorCode.JOB_DEAD_LETTER_STATE_INVALID,
		`Dead letter ${id} carries no payload to put back on its queue: discard it with a reason instead.`
	);
}

function queueRefused(index: number, deadLetter: JobDeadLetter): IDeadLetterOutcome {
	return refused(
		index,
		deadLetter.id,
		HttpStatus.SERVICE_UNAVAILABLE,
		ApiErrorCode.SERVICE_UNAVAILABLE,
		`Queue "${deadLetter.queueName}" did not take the job, so dead letter ${deadLetter.id} stays new: try again once the queue is back.`
	);
}

function noQueue(): ApiException {
	return new ApiException(
		HttpStatus.SERVICE_UNAVAILABLE,
		ApiErrorCode.SERVICE_UNAVAILABLE,
		'This server has no queue connection, so nothing can be put back on a queue: enable Redis for the API to replay dead letters.'
	);
}

function reasonRequired(): ApiException {
	return new ApiException(
		HttpStatus.BAD_REQUEST,
		ApiErrorCode.VALIDATION_REQUIRED_FIELD,
		'Say why these failures are not worth retrying: a discard keeps its reason.',
		{ field: 'reason' }
	);
}

function isWaiting(deadLetter: JobDeadLetter): boolean {
	return deadLetter.status === DeadLetterStatus.NEW;
}

function hasPayload(deadLetter: JobDeadLetter): boolean {
	const isAbsent = deadLetter.payload === null || deadLetter.payload === undefined;
	return !isAbsent;
}

function byRequestPosition(left: IDeadLetterRefusal, right: IDeadLetterRefusal): number {
	return left.failure.index - right.failure.index;
}

/**
 * The answer to a selection: what was changed and what was refused, one entry per id of the request, or, when nothing
 * was changed, the first refusal in request order as the error a single letter would answer, with every refusal in
 * `details.items`.
 */
function settled(total: number, outcomes: IDeadLetterOutcome[]): BulkResult<IAdminDeadLetter> {
	const succeeded = outcomes.filter((outcome) => outcome.applied).map((outcome) => outcome.applied);
	const refusals = outcomes.filter((outcome) => outcome.refusal).map((outcome) => outcome.refusal);
	refusals.sort(byRequestPosition);
	const failed = refusals.map((refusal) => refusal.failure);
	if (succeeded.length === 0) {
		const [first] = refusals;
		throw new ApiException(first.status, first.failure.code, first.failure.message, { items: failed });
	}
	return assembleBulkResult<IAdminDeadLetter>({ total, succeeded, failed });
}

/**
 * The dead letters of the installation, for its operator: the list, one letter with its payload, and the replay or
 * discard of a selection.
 *
 * A letter is replayed or discarded once. Each change moves the row out of `NEW` in one conditional statement, so of
 * two operators acting on the same letter at once one is refused with 409. A replay marks the row first and then puts
 * the stored payload back on the letter's queue under {@link replayJobIdOf}; when the queue does not take it, the row
 * is put back to `NEW` and the letter answers 503.
 */
@Injectable()
export class AdminDeadLettersService {
	private readonly logger = new Logger(AdminDeadLettersService.name);

	constructor(
		private readonly store: AdminDeadLetterStoreService,
		// Optional: the queue connection exists only where Redis is enabled for the API process.
		@Optional() private readonly queue?: SchedulerQueueService
	) {}

	/** A page of the dead letters of every tenant, newest failure first, without their payloads. */
	async list(filter: IAdminDeadLettersFilter): Promise<IPagination<IAdminDeadLetter>> {
		const page = await this.store.listPage(filter);
		return { items: page.items.map(toAdminDeadLetter), total: page.total };
	}

	/** @throws ApiException 404 `JOB_DEAD_LETTER_NOT_FOUND` for a letter the store does not hold. */
	async findOne(id: ID): Promise<IAdminDeadLetterDetail> {
		const [deadLetter] = await this.store.findByIds([letterIdOf(id)]);
		if (!deadLetter) {
			throw new ApiException(
				HttpStatus.NOT_FOUND,
				ApiErrorCode.JOB_DEAD_LETTER_NOT_FOUND,
				`No dead letter ${id}.`
			);
		}
		return toAdminDeadLetterDetail(deadLetter);
	}

	/**
	 * Puts each letter of the selection back on its queue, once.
	 *
	 * @param ids The letters, in the operator's order.
	 * @param replayedById Who replays them.
	 * @throws ApiException 503 when this server has no queue connection; the first refusal when none was replayed.
	 */
	async replay(ids: ID[], replayedById: ID | null): Promise<BulkResult<IAdminDeadLetter>> {
		if (!this.queue) {
			throw noQueue();
		}
		const selection = selectionOf(ids);
		const letters = await this.lettersById(selection.letters);
		const outcomes: IDeadLetterOutcome[] = [...selection.repeats];
		for (const { index, id } of selection.letters) {
			outcomes.push(await this.replayOne(index, id, letters.get(id), replayedById));
		}
		return settled(selection.total, outcomes);
	}

	/**
	 * Discards each letter of the selection with the reason, keeping the rows.
	 *
	 * @param ids The letters, in the operator's order.
	 * @param reason Why they are not worth retrying.
	 * @param discardedById Who decided.
	 * @throws ApiException 400 `VALIDATION_REQUIRED_FIELD` for a blank reason; the first refusal when none was
	 * discarded.
	 */
	async discard(ids: ID[], reason: string, discardedById: ID | null): Promise<BulkResult<IAdminDeadLetter>> {
		const statedReason = String(reason ?? '').trim();
		if (statedReason.length === 0) {
			throw reasonRequired();
		}
		const selection = selectionOf(ids);
		const letters = await this.lettersById(selection.letters);
		const outcomes: IDeadLetterOutcome[] = [...selection.repeats];
		for (const { index, id } of selection.letters) {
			outcomes.push(await this.discardOne(index, id, letters.get(id), statedReason, discardedById));
		}
		return settled(selection.total, outcomes);
	}

	private async lettersById(letters: ISelectedLetter[]): Promise<Map<ID, JobDeadLetter>> {
		const rows = await this.store.findByIds(letters.map((letter) => letter.id));
		return new Map(rows.map((row) => [letterIdOf(row.id), row]));
	}

	private async replayOne(
		index: number,
		id: ID,
		deadLetter: JobDeadLetter | undefined,
		replayedById: ID | null
	): Promise<IDeadLetterOutcome> {
		if (!deadLetter) {
			return notFound(index, id);
		}
		if (!isWaiting(deadLetter)) {
			return alreadyHandled(index, deadLetter);
		}
		if (!hasPayload(deadLetter)) {
			return withoutPayload(index, id);
		}
		const replayedJobId = replayJobIdOf(id);
		const replay = { replayedAt: new Date(), replayedByUserId: replayedById ?? undefined, replayedJobId };
		const marked = await this.store.markReplayed(deadLetter, replay);
		if (!marked) {
			return handledMeanwhile(index, id);
		}
		const enqueued = await this.enqueue(deadLetter, replayedJobId);
		if (!enqueued) {
			await this.store.unmarkReplayed(deadLetter);
			return queueRefused(index, deadLetter);
		}
		return applied(index, id);
	}

	private async discardOne(
		index: number,
		id: ID,
		deadLetter: JobDeadLetter | undefined,
		reason: string,
		discardedById: ID | null
	): Promise<IDeadLetterOutcome> {
		if (!deadLetter) {
			return notFound(index, id);
		}
		if (!isWaiting(deadLetter)) {
			return alreadyHandled(index, deadLetter);
		}
		const discard = { discardedAt: new Date(), reason, discardedByUserId: discardedById ?? undefined };
		const marked = await this.store.markDiscarded(deadLetter, discard);
		if (!marked) {
			return handledMeanwhile(index, id);
		}
		return applied(index, id);
	}

	/** Hands the stored payload back to the letter's queue, as it was enqueued; false when the queue did not take it. */
	private async enqueue(deadLetter: JobDeadLetter, jobId: string): Promise<boolean> {
		try {
			await this.queue.enqueue({
				queueName: deadLetter.queueName,
				jobName: deadLetter.jobName,
				data: deadLetter.payload,
				options: { jobId }
			});
			return true;
		} catch (error) {
			this.logger.warn(
				`Queue "${deadLetter.queueName}" did not take the replay of dead letter ${deadLetter.id}: ${(error as Error)?.message}`
			);
			return false;
		}
	}
}
