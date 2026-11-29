import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from 'redis';
import { REDIS_THROTTLER_TIMEOUT_MS } from '../throttler/redis-throttler.storage';
import { IPublicFormDefenceClock } from './public-form-defence.clock';

type RedisClient = ReturnType<typeof createClient>;

const KEY_PREFIX = 'public-form-defence:';

/**
 * Upper bound on the windows kept by the in-process store, so a spray of distinct email addresses cannot
 * grow it without limit. The oldest window is dropped first.
 */
export const PUBLIC_FORM_COUNTERS_MEMORY_MAX_ENTRIES = 50_000;

/** The answer to one request for a use of an allowance. */
export interface PublicFormAllowance {
	readonly granted: boolean;
	/** For a refusal: seconds until the window ends. */
	readonly retryAfterSeconds: number;
}

/**
 * Allowances of `limit` uses per window. A refused request takes nothing, and a use taken for a submission
 * that ends up refused or challenged is given back, so only accepted submissions spend an allowance.
 */
export interface PublicFormCounters {
	/** Takes one use; throws when the store cannot answer. */
	take(key: string, limit: number, windowMs: number): Promise<PublicFormAllowance>;
	/** Gives back one use taken by {@link take}. */
	giveBack(key: string): Promise<void>;
}

const GRANTED: PublicFormAllowance = Object.freeze({ granted: true, retryAfterSeconds: 0 });

/** A refusal until the window ends, never announced as less than a second. */
function refusedFor(remainingMs: number): PublicFormAllowance {
	const seconds = Math.ceil(remainingMs / 1_000);

	return { granted: false, retryAfterSeconds: Math.max(1, seconds) };
}

/** One window of an allowance in the process. */
interface MemoryWindow {
	count: number;
	readonly endsAt: number;
}

/** The store of a deployment without Redis, timed by the defence's clock. */
export class MemoryPublicFormCounters implements PublicFormCounters {
	private readonly windows = new Map<string, MemoryWindow>();

	constructor(private readonly clock: IPublicFormDefenceClock) {}

	async take(key: string, limit: number, windowMs: number): Promise<PublicFormAllowance> {
		const now = this.clock.now();
		const window = this.liveWindow(key, now, windowMs);

		if (window.count >= limit) {
			return refusedFor(window.endsAt - now);
		}

		window.count += 1;

		return GRANTED;
	}

	async giveBack(key: string): Promise<void> {
		const window = this.windows.get(key);

		if (window === undefined) {
			return;
		}

		window.count = Math.max(0, window.count - 1);
	}

	/** The window running now for the key, a new one when the last has ended. */
	private liveWindow(key: string, now: number, windowMs: number): MemoryWindow {
		const current = this.windows.get(key);

		if (current !== undefined && current.endsAt > now) {
			return current;
		}

		this.windows.delete(key);
		this.makeRoom();

		const fresh: MemoryWindow = { count: 0, endsAt: now + windowMs };

		this.windows.set(key, fresh);

		return fresh;
	}

	private makeRoom(): void {
		if (this.windows.size < PUBLIC_FORM_COUNTERS_MEMORY_MAX_ENTRIES) {
			return;
		}

		const oldest = this.windows.keys().next();

		if (!oldest.done) {
			this.windows.delete(oldest.value);
		}
	}
}

/** Rejects once `milliseconds` have passed, unless `signal` cancels it first. */
async function failAfter(milliseconds: number, signal: AbortSignal): Promise<never> {
	await delay(milliseconds, undefined, { ref: false, signal });

	throw new Error(`Redis did not answer within ${milliseconds}ms`);
}

/**
 * Bounds one sequence of commands: a node-redis client that is disconnected parks commands in its offline
 * queue instead of rejecting them, and this sits on a public form's submission.
 */
async function withinDeadline<T>(operation: Promise<T>): Promise<T> {
	const cancel = new AbortController();

	try {
		return await Promise.race([operation, failAfter(REDIS_THROTTLER_TIMEOUT_MS, cancel.signal)]);
	} finally {
		cancel.abort();
	}
}

/** A client that is not connected is not asked: it would replay the commands long after this request. */
function assertConnected(client: RedisClient): void {
	if (client.isReady === false) {
		throw new Error('Redis client is not connected');
	}
}

/** The store shared by every API replica, on the platform's Redis. */
export class RedisPublicFormCounters implements PublicFormCounters {
	constructor(private readonly client: RedisClient) {}

	take(key: string, limit: number, windowMs: number): Promise<PublicFormAllowance> {
		return withinDeadline(this.takeInRedis(`${KEY_PREFIX}${key}`, limit, windowMs));
	}

	giveBack(key: string): Promise<void> {
		return withinDeadline(this.giveBackInRedis(`${KEY_PREFIX}${key}`));
	}

	/**
	 * Counts the use first and takes it back when it went over the limit, so two replicas answering at the
	 * same moment never grant more than the limit between them.
	 */
	private async takeInRedis(redisKey: string, limit: number, windowMs: number): Promise<PublicFormAllowance> {
		assertConnected(this.client);

		const results = await this.client.multi().incr(redisKey).pTTL(redisKey).exec();
		const count = Number(results?.[0]);
		let remainingMs = Number(results?.[1]);

		if (!Number.isInteger(count)) {
			throw new Error('Redis returned no count');
		}

		// -1: the key has no expiry yet (first use of the window); -2: it vanished between the two commands.
		const hasExpiry = remainingMs > 0;

		if (!hasExpiry) {
			await this.client.pExpire(redisKey, windowMs);
			remainingMs = windowMs;
		}

		if (count > limit) {
			await this.client.decr(redisKey);
			return refusedFor(remainingMs);
		}

		return GRANTED;
	}

	private async giveBackInRedis(redisKey: string): Promise<void> {
		assertConnected(this.client);

		const results = await this.client.multi().decr(redisKey).pTTL(redisKey).exec();
		const remainingMs = Number(results?.[1]);

		// The window ended before the use came back: the decrement made a key without expiry, which would
		// otherwise stay forever.
		if (remainingMs === -1) {
			await this.client.del(redisKey);
		}
	}
}

/**
 * Upper bound on the spent challenges kept by the in-process store. A spent challenge is never forgotten
 * before it expires, so once full the store refuses new spends instead of dropping a live one.
 */
export const PUBLIC_FORM_SPENT_CHALLENGES_MAX_ENTRIES = 50_000;

/** The solved challenges already spent, each kept until its challenge expires. */
export interface PublicFormSpentChallenges {
	/**
	 * Records a solved challenge as spent until `expiresAt`. `false` when it was spent before or cannot be
	 * kept; throws when the store cannot answer.
	 */
	spend(key: string, expiresAt: number): Promise<boolean>;
}

/** The spent challenges of a deployment without Redis, apart from the allowances so none is evicted. */
export class MemoryPublicFormSpentChallenges implements PublicFormSpentChallenges {
	private readonly expiries = new Map<string, number>();

	constructor(
		private readonly clock: IPublicFormDefenceClock,
		private readonly capacity: number = PUBLIC_FORM_SPENT_CHALLENGES_MAX_ENTRIES
	) {}

	async spend(key: string, expiresAt: number): Promise<boolean> {
		const now = this.clock.now();
		const spentUntil = this.expiries.get(key);

		if (spentUntil !== undefined && spentUntil > now) {
			return false;
		}

		if (!this.hasRoom(now)) {
			return false;
		}

		this.expiries.set(key, expiresAt);

		return true;
	}

	/** Forgets the challenges that expired when the store is full, and says whether one more fits. */
	private hasRoom(now: number): boolean {
		if (this.expiries.size < this.capacity) {
			return true;
		}

		for (const [key, expiresAt] of this.expiries) {
			if (expiresAt <= now) {
				this.expiries.delete(key);
			}
		}

		return this.expiries.size < this.capacity;
	}
}

/** The spent challenges shared by every API replica, each a Redis key that expires with its challenge. */
export class RedisPublicFormSpentChallenges implements PublicFormSpentChallenges {
	constructor(
		private readonly client: RedisClient,
		private readonly clock: IPublicFormDefenceClock
	) {}

	spend(key: string, expiresAt: number): Promise<boolean> {
		return withinDeadline(this.spendInRedis(`${KEY_PREFIX}spent:${key}`, expiresAt));
	}

	private async spendInRedis(redisKey: string, expiresAt: number): Promise<boolean> {
		assertConnected(this.client);

		const remainingMs = expiresAt - this.clock.now();
		const reply = await this.client.set(redisKey, '1', { NX: true, PX: Math.max(1, remainingMs) });

		return reply === 'OK';
	}
}
