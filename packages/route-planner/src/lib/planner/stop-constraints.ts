import { CapacityLoad, EpochSeconds, TimeWindow, TripRoute, TripStop } from '../trip.types';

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

/**
 * The amount of a dimension in a load; 0 when the load does not list it. Dimension names are the consumer's, so only
 * the load's own keys count: `constructor` or `toString` would otherwise read what every object inherits.
 */
export function loadAmount(load: CapacityLoad | undefined, dimension: string): number {
	const listed = load !== undefined && Object.hasOwn(load, dimension);
	if (listed) {
		return load[dimension];
	}
	return 0;
}

/**
 * The sum of two loads, per dimension. Summed in a map and returned as own keys, so a dimension named `__proto__`
 * is kept as a number instead of being taken for the object's prototype.
 */
export function addLoad(current: CapacityLoad, added: CapacityLoad | undefined): CapacityLoad {
	const totals = new Map<string, number>(Object.entries(current));
	for (const [dimension, amount] of Object.entries(added ?? {})) {
		const before = totals.get(dimension) ?? 0;
		totals.set(dimension, before + amount);
	}
	return Object.fromEntries(totals);
}

/**
 * Each dimension where a load passes a capacity. Amounts are compared exactly, so whole units (grams, liters) keep
 * the sums exact; a dimension the capacity does not list has no limit.
 */
export function overCapacity(load: CapacityLoad, capacity: CapacityLoad | undefined): CapacityExcess[] {
	const excesses: CapacityExcess[] = [];
	for (const [dimension, limit] of Object.entries(capacity ?? {})) {
		const carried = loadAmount(load, dimension);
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

/**
 * Refuses a window whose times are not whole seconds, or that closes before it opens: it could never be met, and no
 * lateness could be measured from it.
 */
export function assertTimeWindows(stop: TripStop): void {
	const windows = stop.timeWindows ?? [];
	for (const [index, window] of windows.entries()) {
		assertWholeNumber(window.opensAt, `Stop ${stop.id}: timeWindows[${index}].opensAt`);
		assertWholeNumber(window.closesAt, `Stop ${stop.id}: timeWindows[${index}].closesAt`);
		if (window.closesAt < window.opensAt) {
			throw new RangeError(`Stop ${stop.id} has a time window that closes before it opens.`);
		}
	}
}

/** Refuses a service time that is negative or not whole seconds: a route would leave the stop before reaching it. */
export function assertServiceSeconds(stop: TripStop): void {
	// Plans travel as JSON, where an absent value can arrive as null.
	const serviceSeconds: number | null | undefined = stop.serviceSeconds;
	const absent = serviceSeconds === undefined || serviceSeconds === null;
	if (absent) {
		return;
	}
	assertWholeAmount(serviceSeconds, `Stop ${stop.id}: serviceSeconds`);
}

/**
 * Refuses a load or capacity amount that is not a finite number, or that is negative: a NaN amount would never pass a
 * limit, so the limit would stop applying. Neither a delivery trip nor a technician's day picks goods up on the way, so
 * a stop only ever adds to a load.
 */
export function assertLoadAmounts(load: CapacityLoad | null | undefined, label: string): void {
	for (const [dimension, amount] of Object.entries(load ?? {})) {
		const amountLabel = `${label}.${dimension}`;
		if (!Number.isFinite(amount)) {
			throw new RangeError(`${amountLabel} must be a finite number (got ${amount}).`);
		}
		if (amount < 0) {
			throw new RangeError(`${amountLabel} cannot be negative (got ${amount}).`);
		}
	}
}

/** Refuses a departure or a return limit that is not whole seconds. */
export function assertRouteTimes(route: TripRoute): void {
	assertWholeNumber(route.departsAt, `Route ${route.id}: departsAt`);
	const returnBy = route.returnBy;
	const unlimited = returnBy === undefined || returnBy === null;
	if (unlimited) {
		return;
	}
	assertWholeNumber(returnBy, `Route ${route.id}: returnBy`);
}

/** Refuses a value that is not a whole number: times and durations are whole seconds, distances whole meters. */
export function assertWholeNumber(value: number, label: string): void {
	if (Number.isSafeInteger(value)) {
		return;
	}
	throw new RangeError(`${label} must be a whole number (got ${value}).`);
}

/** Refuses an amount, such as a duration or a distance, that is negative or not whole. */
export function assertWholeAmount(value: number, label: string): void {
	assertWholeNumber(value, label);
	if (value < 0) {
		throw new RangeError(`${label} cannot be negative (got ${value}).`);
	}
}
