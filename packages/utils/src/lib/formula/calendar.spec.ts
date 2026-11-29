import {
	MILLISECONDS_PER_DAY,
	addMonthsToDay,
	calendarDayOf,
	dayNumberOf,
	dayNumberOfInstant,
	daysInMonth,
	formatIsoDate,
	isCalendarDay,
	isDayNumberInRange,
	isLeapYear,
	parseIsoDate,
	parseIsoDateTime,
	wholeMonthsBetween
} from './calendar';

/**
 * @param text A date written `YYYY-MM-DD`.
 * @returns Its day number; the test fails when it does not read.
 */
function day(text: string): number {
	const parsed = parseIsoDate(text);

	if (parsed === null) {
		throw new Error(`"${text}" is not a date`);
	}

	return parsed;
}

describe('calendar', () => {
	it('numbers days from 1970-01-01 as the engine does from 1970 on', () => {
		expect(dayNumberOf({ year: 1970, month: 1, day: 1 })).toBe(0);

		for (const text of ['1969-12-31', '2000-02-29', '2024-12-31', '2026-11-29', '2100-03-01']) {
			expect(day(text) * MILLISECONDS_PER_DAY).toBe(Date.parse(`${text}T00:00:00Z`));
		}
	});

	it('reads a day number back into the same day, across leap years and centuries', () => {
		for (let number = day('1899-12-25'); number <= day('2001-01-05'); number += 13) {
			expect(dayNumberOf(calendarDayOf(number))).toBe(number);
		}

		expect(calendarDayOf(day('0001-01-01'))).toEqual({ year: 1, month: 1, day: 1 });
		expect(calendarDayOf(day('9999-12-31'))).toEqual({ year: 9999, month: 12, day: 31 });
	});

	it('knows leap years and month lengths', () => {
		expect([1900, 2000, 2024, 2026].map(isLeapYear)).toEqual([false, true, true, false]);
		expect(daysInMonth(2024, 2)).toBe(29);
		expect(daysInMonth(2026, 2)).toBe(28);
		expect(daysInMonth(2026, 4)).toBe(30);
		expect(daysInMonth(2026, 12)).toBe(31);
	});

	it('accepts only days of the calendar, years 1 to 9999', () => {
		expect(isCalendarDay(2024, 2, 29)).toBe(true);
		expect(isCalendarDay(2026, 2, 29)).toBe(false);
		expect(isCalendarDay(2026, 13, 1)).toBe(false);
		expect(isCalendarDay(0, 1, 1)).toBe(false);
		expect(isCalendarDay(2026, 1.5, 1)).toBe(false);
		expect(isDayNumberInRange(day('0001-01-01') - 1)).toBe(false);
		expect(isDayNumberInRange(day('9999-12-31'))).toBe(true);
		expect(isDayNumberInRange(0.5)).toBe(false);
	});

	it('reads and writes dates as YYYY-MM-DD only', () => {
		expect(formatIsoDate(day('0042-03-07'))).toBe('0042-03-07');

		for (const text of ['2026-1-01', '2026-02-30', '26-01-01', '2026-01-01T00:00:00Z', ' 2026-01-01']) {
			expect(parseIsoDate(text)).toBeNull();
		}
	});

	it('reads a date and time only with its offset, so it is the same instant everywhere', () => {
		expect(parseIsoDateTime('2026-11-29T09:30:00Z')).toBe(Date.UTC(2026, 10, 29, 9, 30));
		expect(parseIsoDateTime('2026-11-29T09:30:00.250+01:00')).toBe(Date.UTC(2026, 10, 29, 8, 30, 0, 250));
		expect(parseIsoDateTime('2026-11-29T09:30Z')).toBe(Date.UTC(2026, 10, 29, 9, 30));
		expect(parseIsoDateTime('2026-11-29T09:30:00')).toBeNull();
		expect(parseIsoDateTime('2026-02-30T09:30:00Z')).toBeNull();
		expect(parseIsoDateTime('November 29, 2026')).toBeNull();
	});

	it('takes the day of an instant in UTC', () => {
		expect(dayNumberOfInstant(Date.UTC(2026, 10, 29, 23, 59))).toBe(day('2026-11-29'));
		expect(dayNumberOfInstant(-1)).toBe(day('1969-12-31'));
	});

	it('adds months, keeping the day or the last day of a shorter month', () => {
		expect(formatIsoDate(addMonthsToDay(day('2026-01-31'), 1))).toBe('2026-02-28');
		expect(formatIsoDate(addMonthsToDay(day('2024-01-31'), 1))).toBe('2024-02-29');
		expect(formatIsoDate(addMonthsToDay(day('2026-11-15'), 3))).toBe('2027-02-15');
		expect(formatIsoDate(addMonthsToDay(day('2026-03-31'), -1))).toBe('2026-02-28');
		expect(formatIsoDate(addMonthsToDay(day('2026-01-10'), -13))).toBe('2024-12-10');
	});

	it('counts whole months between two dates, either way round', () => {
		expect(wholeMonthsBetween(day('2026-01-15'), day('2026-02-15'))).toBe(1);
		expect(wholeMonthsBetween(day('2026-01-15'), day('2026-02-14'))).toBe(0);
		expect(wholeMonthsBetween(day('2025-03-01'), day('2026-03-01'))).toBe(12);
		expect(wholeMonthsBetween(day('2026-02-15'), day('2026-01-15'))).toBe(-1);
		expect(wholeMonthsBetween(day('2026-02-14'), day('2026-01-15'))).toBe(0);
	});
});
