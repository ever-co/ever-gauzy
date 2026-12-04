import { HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, merge, Subject, timer } from 'rxjs';
import { auditTime, catchError, filter, switchMap, takeUntil, tap } from 'rxjs/operators';
import { CHAT_EVENT_NAMES, IChatStates } from '@gauzy/contracts';
import { CHAT_BADGE_POLL_MS, CHAT_LIVE_LIST_AUDIT_MS } from '../chat-ui.constants';
import { badgeText } from '../chat-ui.helpers';
import { ChatAvailabilityService, isFinalRefusal } from './chat-availability.service';
import { ChatHint, coalesceReads } from './chat-live';
import { ChatLiveService, isTabVisible } from './chat-live.service';
import { ChatUiService } from './chat-ui.service';

/** How many conversations hold unread messages, plus the followed threads with unread replies. */
export function unreadOf(states: IChatStates | null | undefined): number {
	const conversations = (states?.states ?? []).filter((state) => (state.unreadCount ?? 0) > 0 || (state.mentionCount ?? 0) > 0).length;
	const threads = (states?.threads ?? []).filter((thread) => (thread.unreadReplies ?? 0) > 0).length;
	return conversations + threads;
}

/**
 * Every unread message, mention and thread reply, added up. Unlike {@link unreadOf} it grows with each new message,
 * even in a conversation already unread, so a rise means something new came in.
 */
export function unreadTotalOf(states: IChatStates | null | undefined): number {
	const conversations = (states?.states ?? []).reduce((sum, state) => sum + (state.unreadCount ?? 0) + (state.mentionCount ?? 0), 0);
	const threads = (states?.threads ?? []).reduce((sum, thread) => sum + (thread.unreadReplies ?? 0), 0);
	return conversations + threads;
}

/** The chat events that can move the count: my state, a message created or deleted, a thread, a membership. */
const BADGE_EVENTS = new Set<string>([
	CHAT_EVENT_NAMES.MEMBER_STATE_CHANGED,
	CHAT_EVENT_NAMES.MESSAGE_CREATED,
	CHAT_EVENT_NAMES.MESSAGE_DELETED,
	CHAT_EVENT_NAMES.THREAD_CHANGED,
	CHAT_EVENT_NAMES.CONVERSATION_CHANGED
]);

/** Whether a chat event can change how many conversations and threads hold something unread. */
export function movesBadge(hint: Pick<ChatHint, 'name'>): boolean {
	return BADGE_EVENTS.has(hint.name);
}

/**
 * How many of my conversations and followed threads hold something unread, for every place that tells me about new
 * messages away from them: the header's chat icon and the Chat entry of the sidebar. One read serves them all.
 */
@Injectable({ providedIn: 'root' })
export class ChatUnreadService {
	private readonly api = inject(ChatUiService);
	private readonly live = inject(ChatLiveService);
	private readonly availability = inject(ChatAvailabilityService);
	private readonly translate = inject(TranslateService);
	private readonly destroyRef = inject(DestroyRef);
	/** A final refusal (the chat went away for this scope) stops the reads until the scope changes. */
	private readonly refused$ = new Subject<void>();
	private started = false;

	/** How many conversations and threads hold something unread. */
	readonly count = signal(0);
	/** The count as a badge shows it: empty for none, `99+` above 99. */
	readonly text = computed(() => badgeText(this.count()));
	/**
	 * How many times something new came in since the app opened: one more each time a read finds more unread messages
	 * than the read before it in the same scope. The first read of a scope (what was already waiting) does not count.
	 */
	readonly arrivals = signal(0);

	/**
	 * The sidebar's mark for the Chat entry: the count (empty while nothing is unread, so nothing shows) and `flash`,
	 * which moves on each arrival so the row lights up for a moment.
	 */
	navBadge(): { text: string; label: string; flash: number } {
		const text = this.text();
		const label = text ? this.translate.instant('CHAT.BADGE_LABEL', { count: this.count() }) : '';
		return { text, label, flash: this.arrivals() };
	}

	/**
	 * Reads my states, anew for every scope the chat is served in: at once, after every write of the page, when a chat
	 * event that moves the count arrives (live; a burst is read once), after a reconnect, and on a timer as the fallback.
	 * Only the first call starts; later ones do nothing.
	 */
	start(): void {
		if (this.started) return;
		this.started = true;
		this.availability.scope$
			.pipe(
				switchMap((scope) => {
					this.count.set(0);
					if (!scope) return EMPTY;
					// The unread messages the last read of this scope found; null before its first read.
					let lastTotal: number | null = null;
					const events$ = this.live.hints$.pipe(
						filter((hint) => movesBadge(hint) && isTabVisible()),
						auditTime(CHAT_LIVE_LIST_AUDIT_MS)
					);
					return merge(timer(0), this.live.ticks(CHAT_BADGE_POLL_MS), this.api.changed$, events$, this.live.catchUp$).pipe(
						// A read under way finishes; triggers meanwhile ask for one more after it.
						coalesceReads(() => this.readStates()),
						takeUntil(this.refused$),
						tap((states) => {
							const total = unreadTotalOf(states);
							if (lastTotal !== null && total > lastTotal) this.arrivals.update((n) => n + 1);
							lastTotal = total;
						})
					);
				}),
				takeUntilDestroyed(this.destroyRef)
			)
			.subscribe((states) => this.count.set(unreadOf(states)));
	}

	private readStates() {
		return this.api.states().pipe(
			catchError((error: HttpErrorResponse) => {
				if (isFinalRefusal(error)) {
					this.count.set(0);
					this.refused$.next();
				}
				return EMPTY;
			})
		);
	}
}
