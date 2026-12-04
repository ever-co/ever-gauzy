// The ui-core barrel boots half the app (and needs packages this spec does not): what the chat names from it is doubled.
jest.mock('@gauzy/ui-core/core', () => ({ RealtimeSocketService: class RealtimeSocketService {}, Store: class Store {} }));
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, NEVER, of, Subject, throwError } from 'rxjs';
import { IChatStates } from '@gauzy/contracts';
import { ChatAvailabilityService, ChatScope } from './chat-availability.service';
import { ChatLiveService } from './chat-live.service';
import { ChatUiService } from './chat-ui.service';
import { ChatUnreadService } from './chat-unread.service';

describe('ChatUnreadService', () => {
	const unread = (count: number): IChatStates =>
		({ states: Array.from({ length: count }, (_, i) => ({ conversationId: `c${i}`, unreadCount: 1, mentionCount: 0 })), threads: [] }) as never;

	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	/** The first read of a scope waits for `timer(0)`. */
	const tick = () => jest.advanceTimersByTime(0);

	function setUp() {
		const scope$ = new BehaviorSubject<ChatScope | null>({ userId: 'u1', organizationId: 'o1' });
		const changed$ = new Subject<void>();
		const api = { states: jest.fn(() => of(unread(2))), changed$ };
		TestBed.configureTestingModule({
			providers: [
				{ provide: ChatUiService, useValue: api },
				{ provide: ChatAvailabilityService, useValue: { scope$ } },
				{ provide: ChatLiveService, useValue: { hints$: NEVER, catchUp$: NEVER, ticks: () => NEVER } },
				{ provide: TranslateService, useValue: { instant: (_key: string, params: { count: number }) => `Chat: ${params.count} unread` } }
			]
		});
		return { service: TestBed.inject(ChatUnreadService), api, scope$, changed$ };
	}

	it('reads the count once started, again after a write, and starts only once', () => {
		const { service, api, changed$ } = setUp();
		expect(service.navBadge()).toBeNull();

		service.start();
		service.start();
		tick();
		expect(api.states).toHaveBeenCalledTimes(1);
		expect(service.count()).toBe(2);
		expect(service.navBadge()).toEqual({ text: '2', label: 'Chat: 2 unread' });

		api.states.mockReturnValue(of(unread(0)));
		changed$.next();
		expect(api.states).toHaveBeenCalledTimes(2);
		expect(service.navBadge()).toBeNull();
	});

	it('clears the count when the user signs out, and when the chat is refused for good', () => {
		const { service, api, scope$ } = setUp();
		service.start();
		tick();
		expect(service.count()).toBe(2);

		scope$.next(null);
		expect(service.count()).toBe(0);

		api.states.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
		scope$.next({ userId: 'u2', organizationId: 'o1' });
		tick();
		expect(api.states).toHaveBeenCalledTimes(2);
		expect(service.count()).toBe(0);
	});
});
