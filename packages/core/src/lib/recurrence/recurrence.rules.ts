/**
 * The rules of a recurrence, on calendar days (`YYYY-MM-DD`) of the organization's time zone. A day is not an
 * instant: the same key means the same day in every zone, and a caller reads "today" in the organization's own.
 */

const DAY_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** The day key's midnight in UTC, in milliseconds; NaN for a text that is not a day key. */
function utcOf(dayKey: string): number {
	const match = DAY_KEY_PATTERN.exec(dayKey ?? '');
	if (!match) {
		return Number.NaN;
	}
	return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** The day key of a UTC midnight. */
function dayKeyOfUtc(utc: number): string {
	return new Date(utc).toISOString().slice(0, 10);
}

/** Whether a text is a day that exists, `YYYY-MM-DD` (2026-02-30 is not one). */
export function isRealDay(dayKey: unknown): dayKey is string {
	if (typeof dayKey !== 'string') {
		return false;
	}
	const utc = utcOf(dayKey);
	return Number.isFinite(utc) && dayKeyOfUtc(utc) === dayKey;
}

/** The day `days` after a day (before it, for a negative count). */
export function addDaysToDay(dayKey: string, days: number): string {
	return dayKeyOfUtc(utcOf(dayKey) + days * MS_PER_DAY);
}

/** How many days the second day comes after the first (negative when it comes before). */
export function daysBetween(fromDay: string, toDay: string): number {
	return Math.round((utcOf(toDay) - utcOf(fromDay)) / MS_PER_DAY);
}

/**
 * The same day `months` months later, or the last day of that month when it has fewer days: 2026-01-31 plus one month
 * is 2026-02-28.
 */
export function addMonthsToDay(dayKey: string, months: number): string {
	const [year, month, day] = dayKey.split('-').map(Number);
	const monthIndex = year * 12 + (month - 1) + months;
	const targetYear = Math.floor(monthIndex / 12);
	const targetMonth = monthIndex % 12;
	const daysInTarget = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
	return dayKeyOfUtc(Date.UTC(targetYear, targetMonth, Math.min(day, daysInTarget)));
}
