import { Injectable, Logger } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { Queue } from 'bullmq';
import { messageOf } from '../schedule/repeating-pass';
import { AdminQueueCountsState, IAdminQueueCounts, IAdminQueueReading } from './admin-workers.types';

/** How long one queue's counts may take before the queue reads as unreachable. */
export const QUEUE_READ_TIMEOUT_MS = 2_000;

/**
 * How recent the newest completion point must be to tell the last minute's throughput. A consumer that collects
 * metrics adds a point only when a job completes in a later minute than the previous point, so a newest point older
 * than this means no job completed since.
 */
const METRIC_FRESH_MS = 2 * 60_000;

function isQueue(instance: unknown): instance is Queue {
	return instance instanceof Queue;
}

/** One queue per name: two modules that register the same queue hold two handles on it. */
function uniqueByName(queues: Queue[]): Queue[] {
	const byName = new Map<string, Queue>();
	for (const queue of queues) {
		if (!byName.has(queue.name)) {
			byName.set(queue.name, queue);
		}
	}
	return [...byName.values()];
}

/** The work's answer, or a rejection once the bound passes first: a queue store that is down may never answer. */
async function withinMs<T>(work: Promise<T>, boundMs: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const bound = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`The queue store did not answer within ${boundMs} ms.`)), boundMs);
		timer.unref?.();
	});
	try {
		return await Promise.race([work, bound]);
	} finally {
		clearTimeout(timer);
	}
}

async function oldestWaitingMsOf(queue: Queue, now: Date): Promise<number | null> {
	const [oldest] = await queue.getWaiting(0, 0);
	if (!oldest) {
		return null;
	}
	return Math.max(now.getTime() - oldest.timestamp, 0);
}

async function perMinuteOf(queue: Queue, now: Date): Promise<number | null> {
	const metrics = await queue.getMetrics('completed', 0, 0);
	const [newest] = metrics.data;
	const isCollected = newest !== undefined;
	if (!isCollected) {
		return null;
	}
	const newestAgeMs = now.getTime() - metrics.meta.prevTS;
	if (newestAgeMs > METRIC_FRESH_MS) {
		return 0;
	}
	return newest;
}

/**
 * The queues this process registered on the platform's queue layer, and their counts.
 *
 * A process holds a handle only on the queues its own modules register, so a queue that only another process
 * serves is not among them. A read that fails or outlasts {@link QUEUE_READ_TIMEOUT_MS} answers the queue as
 * unreachable, logged, and never as empty.
 */
@Injectable()
export class AdminQueueReader {
	private readonly logger = new Logger(AdminQueueReader.name);
	private readonly readsInFlight = new Map<string, Promise<IAdminQueueCounts>>();

	constructor(private readonly discovery: DiscoveryService) {}

	/** The queues this process registered, each once. */
	registeredQueues(): Queue[] {
		const instances = this.discovery.getProviders().map((wrapper) => wrapper.instance);
		return uniqueByName(instances.filter(isQueue));
	}

	/**
	 * What the queue store answers for one queue now.
	 *
	 * @param queue A queue this process registered.
	 * @param now The instant the ages are measured from.
	 */
	async read(queue: Queue, now: Date): Promise<IAdminQueueReading> {
		try {
			const counts = await withinMs(this.sharedCountsOf(queue, now), QUEUE_READ_TIMEOUT_MS);
			return { state: AdminQueueCountsState.COUNTED, counts };
		} catch (error) {
			this.logger.warn(`Could not read the counts of queue "${queue.name}": ${messageOf(error)}`);
			return { state: AdminQueueCountsState.UNREACHABLE, counts: null };
		}
	}

	/**
	 * The read of the queue still in flight, or a new one. A read the bound gave up on keeps running against the
	 * store, so while the store stalls each queue holds one read, never one more per refresh.
	 */
	private sharedCountsOf(queue: Queue, now: Date): Promise<IAdminQueueCounts> {
		const inFlight = this.readsInFlight.get(queue.name);
		if (inFlight) {
			return inFlight;
		}
		const read = this.countsOf(queue, now).finally(() => this.readsInFlight.delete(queue.name));
		this.readsInFlight.set(queue.name, read);
		return read;
	}

	private async countsOf(queue: Queue, now: Date): Promise<IAdminQueueCounts> {
		const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed');
		return {
			waiting: counts.waiting,
			active: counts.active,
			delayed: counts.delayed,
			completed: counts.completed,
			failed: counts.failed,
			oldestWaitingMs: await oldestWaitingMsOf(queue, now),
			perMinute: await perMinuteOf(queue, now)
		};
	}
}
