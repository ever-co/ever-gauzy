import { CapacityLoad, EpochSeconds, TimeWindow, TripStop } from '../trip.types';

/** A capacity dimension over its limit, and by how much. */
export interface CapacityExcess {
	dimension: string;
	excess: number;
}

/**
 * The earliest time service can start inside one of the windows for an arrival: the arrival itself when a window is
 * open, the opening of a later window otherwise. `null` when every window closes before the arrival. Without windows
 * a stop can be served at any time.
 */
export function earliestServiceStart(
	arrivesAt: EpochSeconds,
	windows: readonly TimeWindow[] | undefined
): EpochSeconds | null {
	if (!windows || windows.length === 0) {
		return arrivesAt;
	}
	let earliest: EpochSeconds | null = null;
	for (const window of windows) {
		const startsAt = Math.max(arrivesAt, window.opensAt);
		const stillOpen = startsAt <= window.closesAt;
		const sooner = earliest === null || startsAt < earliest;
		if (stillOpen && sooner) {
			earliest = startsAt;
		}
	}
	return earliest;
}

/** How long after the last of its windows closed a stop is reached; 0 when it has no window. */
export function secondsLate(arrivesAt: EpochSeconds, windows: readonly TimeWindow[] | undefined): number {
	if (!windows || windows.length === 0) {
		return 0;
	}
	const closings = windows.map((window) => window.closesAt);
	const lastClose = Math.max(...closings);
	const late = arrivesAt - lastClose;
	return Math.max(0, late);
}

/** The sum of two loads, per dimension. */
export function addLoad(current: CapacityLoad, added: CapacityLoad | undefined): CapacityLoad {
	const total: CapacityLoad = { ...current };
	for (const [dimension, amount] of Object.entries(added ?? {})) {
		const before = total[dimension] ?? 0;
		total[dimension] = before + amount;
	}
	return total;
}

/**
 * Each dimension where a load passes a capacity. Amounts are compared exactly, so whole units (grams, liters) keep
 * the sums exact; a dimension the capacity does not list has no limit.
 */
export function overCapacity(load: CapacityLoad, capacity: CapacityLoad | undefined): CapacityExcess[] {
	const excesses: CapacityExcess[] = [];
	for (const [dimension, limit] of Object.entries(capacity ?? {})) {
		const carried = load[dimension] ?? 0;
		const excess = carried - limit;
		if (excess > 0) {
			excesses.push({ dimension, excess });
		}
	}
	return excesses;
}

/** The time spent at a stop. */
export function serviceSecondsOf(stop: TripStop): number {
	return stop.serviceSeconds ?? 0;
}

/** Refuses a window that closes before it opens: it could never be met, and no lateness could be measured from it. */
export function assertTimeWindows(stop: TripStop): void {
	for (const window of stop.timeWindows ?? []) {
		if (window.closesAt < window.opensAt) {
			throw new RangeError(`Stop ${stop.id} has a time window that closes before it opens.`);
		}
	}
}
