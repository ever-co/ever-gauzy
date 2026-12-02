import { GoalLeadComponent } from './goal-lead.component';

/** Only the keyboard's wait for the reads is exercised, on a bare instance: no template or DI is needed. */
describe('GoalLeadComponent — a key pressed before the card is ready', () => {
	let component: any;
	let trigger: HTMLElement;
	let answer: (logs: unknown[]) => void;

	const press = (key: string) => trigger.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));

	beforeEach(() => {
		component = Object.create(GoalLeadComponent.prototype);
		Object.assign(component, {
			lead: { id: 'lead' },
			store: { selectedOrganization: { id: 'org', tenantId: 'tenant' } },
			timeZoneService: { currentTimeZone: 'UTC' },
			asked: null,
			ready: false,
			wanted: true,
			pendingTrigger: null,
			cardId: 'card',
			cdr: { detectChanges: jest.fn() },
			popover: { show: jest.fn(), hide: jest.fn() },
			cardKeyboard: { onTriggerKeydown: jest.fn() },
			buildPerson: jest.fn(),
			readLogs: () => new Promise((resolve) => (answer = resolve)),
			readTeams: () => Promise.resolve([])
		});
		trigger = document.createElement('span');
		trigger.tabIndex = 0;
		trigger.addEventListener('keydown', (event) => component.onTriggerKeydown(event, component.popover));
		document.body.appendChild(trigger);
		trigger.focus();
	});

	afterEach(() => trigger.remove());

	it.each(['Enter', ' ', 'ArrowDown'])('goes into the card once it is ready (%p)', async (key) => {
		const load = component.load();
		press(key);
		expect(component.cardKeyboard.onTriggerKeydown).not.toHaveBeenCalled();

		answer([]);
		await load;

		expect(component.cardKeyboard.onTriggerKeydown).toHaveBeenCalledTimes(1);
		expect(component.pendingTrigger).toBeNull();
	});

	it('only shows the card when no key was pressed', async () => {
		const load = component.load();
		answer([]);
		await load;

		expect(component.cardKeyboard.onTriggerKeydown).not.toHaveBeenCalled();
		expect(component.popover.show).toHaveBeenCalledTimes(1);
	});

	it('leaves the focus alone when it has moved on', async () => {
		const load = component.load();
		press('Enter');
		trigger.blur();
		answer([]);
		await load;

		expect(component.cardKeyboard.onTriggerKeydown).not.toHaveBeenCalled();
	});

	it('forgets the key when the lead is replaced or the component destroyed', () => {
		press('Enter');
		component.lead = null;
		component.ngOnChanges({ lead: { previousValue: { id: 'lead' } } });
		expect(component.pendingTrigger).toBeNull();

		press('Enter');
		expect(component.pendingTrigger).toBe(trigger);
		component.ngOnDestroy();
		expect(component.pendingTrigger).toBeNull();
	});

	it('goes in at once when the card is ready', () => {
		component.ready = true;
		press('Enter');
		expect(component.cardKeyboard.onTriggerKeydown).toHaveBeenCalledTimes(1);
	});
});

describe('GoalLeadComponent — a read reused within the minute', () => {
	let component: any;
	/** What `Date.now`, and so `moment()`, answers. */
	let now: number;

	/** The organization, time zone and first moment of the day of each time-log read. */
	const reads = (): string[][] =>
		component.readLogs.mock.calls.map(([, organizationId, , timeZone, day]: any[]) => [
			organizationId,
			timeZone,
			day.startDate
		]);

	beforeEach(() => {
		// Half a minute before midnight, in the machine's own zone, where `moment()` starts the day.
		now = new Date(2026, 11, 1, 23, 59, 30).getTime();
		jest.spyOn(Date, 'now').mockImplementation(() => now);
		component = Object.create(GoalLeadComponent.prototype);
		Object.assign(component, {
			lead: { id: 'lead' },
			store: { selectedOrganization: { id: 'org', tenantId: 'tenant' } },
			timeZoneService: { currentTimeZone: 'UTC' },
			asked: null,
			ready: false,
			wanted: false,
			pendingTrigger: null,
			cdr: { detectChanges: jest.fn() },
			buildPerson: jest.fn(),
			readLogs: jest.fn(async () => []),
			readTeams: jest.fn(async () => [])
		});
	});

	afterEach(() => jest.restoreAllMocks());

	it('is reused for the same lead, organization, time zone and day, for a minute', async () => {
		await component.load();
		now += 20_000;
		await component.load();
		expect(component.readLogs).toHaveBeenCalledTimes(1);

		now += 60_000;
		await component.load();
		expect(component.readLogs).toHaveBeenCalledTimes(2);
	});

	it('is not reused once another organization or time zone is picked', async () => {
		await component.load();
		component.store.selectedOrganization = { id: 'other', tenantId: 'tenant' };
		await component.load();
		component.timeZoneService.currentTimeZone = 'Asia/Tokyo';
		await component.load();

		expect(reads().map(([organizationId, timeZone]) => [organizationId, timeZone])).toEqual([
			['org', 'UTC'],
			['other', 'UTC'],
			['other', 'Asia/Tokyo']
		]);
	});

	it('is not reused past midnight', async () => {
		await component.load();
		now += 40_000;
		await component.load();

		expect(reads().map(([, , startDate]) => startDate)).toEqual(['2026-12-01 00:00:00', '2026-12-02 00:00:00']);
	});
});
