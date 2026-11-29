import {
	addLoad,
	assertTimeWindows,
	earliestServiceStart,
	loadAmount,
	overCapacity,
	secondsLate,
	serviceSecondsOf
} from './stop-constraints';

const T0 = 1_800_000_000;
const morning = { opensAt: T0, closesAt: T0 + 3_600 };
const afternoon = { opensAt: T0 + 14_400, closesAt: T0 + 18_000 };

describe('earliestServiceStart', () => {
	it('starts on arrival when the stop has no window', () => {
		expect(earliestServiceStart(T0 + 5, undefined)).toBe(T0 + 5);
		expect(earliestServiceStart(T0 + 5, [])).toBe(T0 + 5);
	});

	it('starts on arrival inside a window, both ends included', () => {
		expect(earliestServiceStart(T0, [morning])).toBe(T0);
		expect(earliestServiceStart(T0 + 3_600, [morning])).toBe(T0 + 3_600);
	});

	it('waits for the next window to open, whatever the order of the windows', () => {
		expect(earliestServiceStart(T0 - 60, [afternoon, morning])).toBe(T0);
		expect(earliestServiceStart(T0 + 3_601, [afternoon, morning])).toBe(T0 + 14_400);
	});

	it('answers null once every window has closed', () => {
		expect(earliestServiceStart(T0 + 18_001, [morning, afternoon])).toBeNull();
	});
});

describe('secondsLate', () => {
	it('counts from the close of the last window', () => {
		expect(secondsLate(T0 + 18_090, [afternoon, morning])).toBe(90);
	});

	it('is 0 without a window, or before the last one closes', () => {
		expect(secondsLate(T0 + 18_090, undefined)).toBe(0);
		expect(secondsLate(T0, [morning])).toBe(0);
	});
});

describe('addLoad and overCapacity', () => {
	it('adds loads per dimension without changing the current one', () => {
		const current = { weightKg: 60 };

		expect(addLoad(current, { weightKg: 30, volumeM3: 2 })).toEqual({ weightKg: 90, volumeM3: 2 });
		expect(addLoad(current, undefined)).toEqual({ weightKg: 60 });
		expect(current).toEqual({ weightKg: 60 });
	});

	it('lists each limited dimension over its limit, and leaves the others free', () => {
		expect(overCapacity({ weightKg: 120, volumeM3: 50 }, { weightKg: 100 })).toEqual([
			{ dimension: 'weightKg', excess: 20 }
		]);
		expect(overCapacity({ weightKg: 100 }, { weightKg: 100, volumeM3: 10 })).toEqual([]);
		expect(overCapacity({ weightKg: 500 }, undefined)).toEqual([]);
	});

	describe.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(
		'a dimension named %s, like an inherited property',
		(dimension: string) => {
			// Built from entries so that `__proto__` is an own key, as it is in parsed JSON.
			const amount = (value: number) => Object.fromEntries([[dimension, value]]);

			it('adds up from zero, as an own number', () => {
				const total = addLoad({}, amount(12));

				expect(Object.entries(total)).toEqual([[dimension, 12]]);
				expect(Object.entries(addLoad(total, amount(3)))).toEqual([[dimension, 15]]);
			});

			it('is reported over capacity', () => {
				const load = addLoad({}, amount(12));

				expect(overCapacity(load, amount(10))).toEqual([{ dimension, excess: 2 }]);
			});

			it('counts as zero when the load does not list it', () => {
				expect(overCapacity({}, amount(10))).toEqual([]);
				expect(loadAmount({}, dimension)).toBe(0);
			});
		}
	);
});

describe('serviceSecondsOf and assertTimeWindows', () => {
	it('counts no service time when the stop gives none', () => {
		expect(serviceSecondsOf({ id: 'acme-store' })).toBe(0);
		expect(serviceSecondsOf({ id: 'acme-store', serviceSeconds: 900 })).toBe(900);
	});

	it('refuses a window that closes before it opens', () => {
		expect(() => assertTimeWindows({ id: 'acme-store', timeWindows: [morning] })).not.toThrow();
		expect(() =>
			assertTimeWindows({ id: 'acme-store', timeWindows: [{ opensAt: T0 + 60, closesAt: T0 }] })
		).toThrow('Stop acme-store has a time window that closes before it opens.');
	});
});
