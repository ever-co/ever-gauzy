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
