import { ITaskTemplateTask, ITaskTemplateWorkingCalendar } from '@gauzy/contracts';
import { moment } from '../core/moment-extend';
import {
	CalendarDay,
	DEFAULT_WEEKEND_DAYS,
	holidayDaysWithin,
	ITimeOffHolidayDates
} from '../time-off-balance/working-days';

const DAY_FORMAT = 'YYYY-MM-DD';

/**
 * How many days in a row a calendar may answer as non-working before the dating gives up: a calendar without a
 * working day for a whole year is a defect, and walking on would never end.
 */
export const MAX_NON_WORKING_DAYS_IN_A_ROW = 366;

/** The first and last working day of a template task, as indexes on a {@link WorkingDayLine}. */
export interface IWorkingDaySpan {
	readonly start: number;
	readonly end: number;
}

/**
 * The working days a template task takes. Its offset is its first working day from the anchor; it lasts its
 * duration, and a milestone (duration 0) starts and ends on the same day.
 */
export function workingDaySpanOf(task: Pick<ITaskTemplateTask, 'offsetDays' | 'durationDays'>): IWorkingDaySpan {
	const start = task.offsetDays ?? 0;
	const days = Math.max(task.durationDays ?? 1, 1);
	return { start, end: start + days - 1 };
}

/** The day `days` calendar days after `day` (before it, when negative). */
export function addCalendarDays(day: CalendarDay, days: number): CalendarDay {
	return moment.utc(day, DAY_FORMAT, true).add(days, 'days').format(DAY_FORMAT);
}

/** Every calendar day from `from` to `to`, both included, earliest first. */
export function calendarDaysBetween(from: CalendarDay, to: CalendarDay): CalendarDay[] {
	const days: CalendarDay[] = [];
	for (let day = from; day <= to; day = addCalendarDays(day, 1)) {
		days.push(day);
	}
	return days;
}

/** The instant a calendar day starts in `timeZone`, the value a task's start and due dates hold. */
export function startOfCalendarDay(day: CalendarDay, timeZone: string): Date {
	return moment.tz(day, DAY_FORMAT, timeZone).toDate();
}

/**
 * The working days around an anchor day, read from a working calendar one window at a time: index 0 is the first
 * working day on or after the anchor, 1 the one after it, and -1 the last working day before the anchor.
 */
export class WorkingDayLine {
	private readonly onOrAfterAnchor: CalendarDay[] = [];
	private readonly beforeAnchor: CalendarDay[] = [];

	constructor(
		private readonly anchor: CalendarDay,
		private readonly calendar: ITaskTemplateWorkingCalendar
	) {}

	/** Reads enough of the calendar to answer every index the spans name. */
	async load(spans: ReadonlyArray<IWorkingDaySpan>): Promise<void> {
		const highest = spans.reduce((reach, span) => Math.max(reach, span.end), 0);
		const lowest = spans.reduce((reach, span) => Math.min(reach, span.start), 0);
		await this.collect(this.onOrAfterAnchor, highest + 1, this.anchor, 1);
		await this.collect(this.beforeAnchor, -lowest, addCalendarDays(this.anchor, -1), -1);
	}

	/** The working day at `index`, once {@link load} has read a span that reaches it. */
	dayAt(index: number): CalendarDay {
		if (index >= 0) {
			return this.onOrAfterAnchor[index];
		}
		return this.beforeAnchor[-index - 1];
	}

	private async collect(days: CalendarDay[], wanted: number, first: CalendarDay, step: 1 | -1): Promise<void> {
		let cursor = first;
		let nonWorkingInARow = 0;
		while (days.length < wanted) {
			const window = walkFrom(cursor, windowLength(wanted - days.length), step);
			const nonWorking = await this.nonWorkingDaysOf(window);
			for (const day of window) {
				const isFull = days.length >= wanted;
				if (isFull) {
					return;
				}
				if (!nonWorking.has(day)) {
					days.push(day);
					nonWorkingInARow = 0;
					continue;
				}
				nonWorkingInARow += 1;
				assertWorkingDayWithinReach(nonWorkingInARow);
			}
			cursor = addCalendarDays(window[window.length - 1], step);
		}
	}

	private async nonWorkingDaysOf(window: CalendarDay[]): Promise<Set<CalendarDay>> {
		const [from, to] = [window[0], window[window.length - 1]].sort();
		return new Set(await this.calendar.nonWorkingDays(from, to));
	}
}

/** Calendar days to read for `workingDays` more working days: five in seven, plus room for holidays. */
function windowLength(workingDays: number): number {
	return Math.ceil((workingDays * 7) / 5) + 14;
}

/** `length` calendar days from `first`, in walking order. */
function walkFrom(first: CalendarDay, length: number, step: 1 | -1): CalendarDay[] {
	const days: CalendarDay[] = [];
	for (let index = 0; index < length; index++) {
		days.push(addCalendarDays(first, index * step));
	}
	return days;
}

function assertWorkingDayWithinReach(nonWorkingInARow: number): void {
	if (nonWorkingInARow > MAX_NON_WORKING_DAYS_IN_A_ROW) {
		throw new Error(`The working calendar has no working day in ${MAX_NON_WORKING_DAYS_IN_A_ROW} days in a row`);
	}
}

/**
 * The working calendar used when the caller passes none: Saturday, Sunday and the organization's official holidays
 * are off. The holidays are read once, on first use.
 */
export class OfficialHolidayWorkingCalendar implements ITaskTemplateWorkingCalendar {
	private holidays: Promise<ReadonlyArray<ITimeOffHolidayDates>> | null = null;

	constructor(private readonly readHolidays: () => Promise<ReadonlyArray<ITimeOffHolidayDates>>) {}

	async nonWorkingDays(from: CalendarDay, to: CalendarDay): Promise<ReadonlyArray<CalendarDay>> {
		const holidays = await this.holidaysOnce();
		const nonWorking = new Set(holidayDaysWithin(holidays, from, to));
		for (const day of calendarDaysBetween(from, to)) {
			if (isWeekendDay(day)) {
				nonWorking.add(day);
			}
		}
		return [...nonWorking].sort();
	}

	private holidaysOnce(): Promise<ReadonlyArray<ITimeOffHolidayDates>> {
		if (!this.holidays) {
			this.holidays = this.readHolidays();
		}
		return this.holidays;
	}
}

function isWeekendDay(day: CalendarDay): boolean {
	const weekday = moment.utc(day, DAY_FORMAT, true).day();
	return DEFAULT_WEEKEND_DAYS.includes(weekday);
}
