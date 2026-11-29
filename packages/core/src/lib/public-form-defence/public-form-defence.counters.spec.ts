import { createClient } from 'redis';
import {
	MemoryPublicFormCounters,
	MemoryPublicFormSpentChallenges,
	PUBLIC_FORM_COUNTERS_MEMORY_MAX_ENTRIES,
	RedisPublicFormCounters,
	RedisPublicFormSpentChallenges
} from './public-form-defence.counters';

type RedisClient = ReturnType<typeof createClient>;

/**
 * The few commands the shared store sends, kept in a map. Expiry does not run by itself: `expire` ends a
 * key's window by hand.
 */
class FakeRedis {
	isReady = true;
	readonly values = new Map<string, number>();
	readonly expiries = new Map<string, number>();

	multi() {
		const queued: Array<() => number> = [];
		const chain = {
			incr: (key: string) => {
				queued.push(() => this.add(key, 1));
				return chain;
			},
			decr: (key: string) => {
				queued.push(() => this.add(key, -1));
				return chain;
			},
			pTTL: (key: string) => {
				queued.push(() => this.remaining(key));
				return chain;
			},
			exec: async () => queued.map((command) => command())
		};

		return chain;
	}

	async pExpire(key: string, milliseconds: number): Promise<number> {
		this.expiries.set(key, milliseconds);
		return 1;
	}

	async decr(key: string): Promise<number> {
		return this.add(key, -1);
	}

	async set(key: string, value: string, options: { NX?: boolean; PX?: number }): Promise<string | null> {
		if (options.NX && this.values.has(key)) {
			return null;
		}

		this.values.set(key, Number(value));
		this.expiries.set(key, options.PX ?? -1);
		return 'OK';
	}

	async del(key: string): Promise<number> {
		this.values.delete(key);
		this.expiries.delete(key);
		return 1;
	}

	expire(key: string): void {
		this.values.delete(key);
		this.expiries.delete(key);
	}

	private add(key: string, step: number): number {
		const value = (this.values.get(key) ?? 0) + step;

		this.values.set(key, value);
		return value;
	}

	private remaining(key: string): number {
		if (!this.values.has(key)) {
			return -2;
		}

		return this.expiries.get(key) ?? -1;
	}
}

describe('MemoryPublicFormCounters', () => {
	let now: number;
	let counters: MemoryPublicFormCounters;

	beforeEach(() => {
		now = Date.UTC(2026, 10, 2, 9, 0, 0);
		counters = new MemoryPublicFormCounters({ now: () => now });
	});

	it('grants up to the limit, then refuses until the window ends without taking anything', async () => {
		await expect(counters.take('marie', 2, 60_000)).resolves.toEqual({ granted: true, retryAfterSeconds: 0 });
		await expect(counters.take('marie', 2, 60_000)).resolves.toMatchObject({ granted: true });

		now += 20_000;

		await expect(counters.take('marie', 2, 60_000)).resolves.toEqual({ granted: false, retryAfterSeconds: 40 });

		now += 40_000;

		await expect(counters.take('marie', 2, 60_000)).resolves.toMatchObject({ granted: true });
	});

	it('takes a use given back again', async () => {
		await counters.take('marie', 1, 60_000);
		await counters.giveBack('marie');

		await expect(counters.take('marie', 1, 60_000)).resolves.toMatchObject({ granted: true });
		await expect(counters.take('marie', 1, 60_000)).resolves.toMatchObject({ granted: false });
	});

	it('keeps a bounded number of windows, dropping the oldest', async () => {
		for (let visitor = 0; visitor <= PUBLIC_FORM_COUNTERS_MEMORY_MAX_ENTRIES; visitor++) {
			await counters.take(`visitor-${visitor}`, 1, 60_000);
		}

		await expect(counters.take('visitor-0', 1, 60_000)).resolves.toMatchObject({ granted: true });
		await expect(
			counters.take(`visitor-${PUBLIC_FORM_COUNTERS_MEMORY_MAX_ENTRIES}`, 1, 60_000)
		).resolves.toMatchObject({ granted: false });
	});
});

describe('RedisPublicFormCounters', () => {
	let redis: FakeRedis;
	let counters: RedisPublicFormCounters;

	beforeEach(() => {
		redis = new FakeRedis();
		counters = new RedisPublicFormCounters(redis as unknown as RedisClient);
	});

	it('starts the window on the first use, and refuses past the limit without keeping the refused use', async () => {
		await expect(counters.take('marie', 1, 60_000)).resolves.toEqual({ granted: true, retryAfterSeconds: 0 });

		expect(redis.expiries.get('public-form-defence:marie')).toBe(60_000);

		await expect(counters.take('marie', 1, 60_000)).resolves.toEqual({ granted: false, retryAfterSeconds: 60 });

		expect(redis.values.get('public-form-defence:marie')).toBe(1);
	});

	it('takes a use given back again', async () => {
		await counters.take('marie', 1, 60_000);
		await counters.giveBack('marie');

		await expect(counters.take('marie', 1, 60_000)).resolves.toMatchObject({ granted: true });
	});

	it('leaves no key without expiry when a use comes back after its window ended', async () => {
		await counters.take('marie', 1, 60_000);
		redis.expire('public-form-defence:marie');

		await counters.giveBack('marie');

		expect(redis.values.has('public-form-defence:marie')).toBe(false);
	});

	it('fails instead of answering when the client is not connected', async () => {
		redis.isReady = false;

		await expect(counters.take('marie', 1, 60_000)).rejects.toThrow('Redis client is not connected');
	});
});

describe('MemoryPublicFormSpentChallenges', () => {
	let now: number;
	let spent: MemoryPublicFormSpentChallenges;

	beforeEach(() => {
		now = Date.UTC(2026, 10, 2, 9, 0, 0);
		spent = new MemoryPublicFormSpentChallenges({ now: () => now }, 2);
	});

	it('spends a challenge once until it expires', async () => {
		await expect(spent.spend('answer', now + 300_000)).resolves.toBe(true);
		await expect(spent.spend('answer', now + 300_000)).resolves.toBe(false);
	});

	it('refuses new spends when full instead of forgetting a challenge that is still live', async () => {
		await spent.spend('first', now + 300_000);
		await spent.spend('second', now + 300_000);

		await expect(spent.spend('third', now + 300_000)).resolves.toBe(false);
		await expect(spent.spend('first', now + 300_000)).resolves.toBe(false);
		await expect(spent.spend('second', now + 300_000)).resolves.toBe(false);
	});

	it('makes room once the challenges it keeps have expired', async () => {
		await spent.spend('first', now + 60_000);
		await spent.spend('second', now + 300_000);

		now += 60_000;

		await expect(spent.spend('third', now + 300_000)).resolves.toBe(true);
		await expect(spent.spend('second', now + 300_000)).resolves.toBe(false);
	});
});

describe('RedisPublicFormSpentChallenges', () => {
	const now = Date.UTC(2026, 10, 2, 9, 0, 0);

	it('spends a challenge once, in a key that expires with the challenge', async () => {
		const redis = new FakeRedis();
		const spent = new RedisPublicFormSpentChallenges(redis as unknown as RedisClient, { now: () => now });

		await expect(spent.spend('answer', now + 300_000)).resolves.toBe(true);
		await expect(spent.spend('answer', now + 300_000)).resolves.toBe(false);

		expect(redis.expiries.get('public-form-defence:spent:answer')).toBe(300_000);
	});

	it('fails instead of answering when the client is not connected', async () => {
		const redis = new FakeRedis();
		const spent = new RedisPublicFormSpentChallenges(redis as unknown as RedisClient, { now: () => now });

		redis.isReady = false;

		await expect(spent.spend('answer', now + 300_000)).rejects.toThrow('Redis client is not connected');
	});
});
