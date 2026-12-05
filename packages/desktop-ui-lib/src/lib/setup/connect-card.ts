/**
 * The optional "Connect to Ever Platform" card of the setup wizard, as plain functions.
 *
 * It is offered once, in the last step, to the person who installs a server of their own (Gauzy Server,
 * Gauzy API Server, or Gauzy Desktop with its integrated server): what connecting brings, "Connect" and
 * "Not now". It never holds the wizard: every field and button of the step works with the card on
 * screen, and "Not now" only removes it. The wizard asks for no licence key and no connect code.
 *
 * It is not offered where the app connects to a server somebody else runs (the Timer and Agent apps, a
 * custom server, Ever's live server): the people who see it are the ones who run the installation.
 */

/** Where this app remembers that the card was answered (once, whatever the answer). */
export const SETUP_CONNECT_CARD_STORAGE_KEY = 'ever-connect.connect-card';

/** Where "Connect" leads: Ever Platform's page that creates a connect code for Ever Gauzy. */
export const SETUP_CONNECT_URL = 'https://app.ever.co/connect/new?product=gauzy';

/** What connecting brings, in the order the card lists it (translation keys). */
export const SETUP_CONNECT_BENEFITS: ReadonlyArray<string> = Object.freeze([
	'TIMER_TRACKER.SETUP.CONNECT_CARD.BENEFIT_ORGANIZATIONS',
	'TIMER_TRACKER.SETUP.CONNECT_CARD.BENEFIT_PROFILE',
	'TIMER_TRACKER.SETUP.CONNECT_CARD.BENEFIT_CREDITS',
	'TIMER_TRACKER.SETUP.CONNECT_CARD.BENEFIT_EVER_ID',
	'TIMER_TRACKER.SETUP.CONNECT_CARD.BENEFIT_LICENCES'
]);

export type SetupConnectChoice = 'connect' | 'not_now';

/** The part of `Storage` the card uses (`localStorage`, or a stand-in). */
export interface SetupKeyValueStore {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

/** This app's `localStorage`, or `null` where there is none: the card then remembers nothing and still works. */
export function setupStorage(): SetupKeyValueStore | null {
	try {
		return typeof window === 'undefined' ? null : (window.localStorage ?? null);
	} catch {
		return null;
	}
}

/** Whether the card was answered in this app already. */
export function setupConnectCardAnswered(storage: SetupKeyValueStore | null | undefined): boolean {
	try {
		return !!storage?.getItem(SETUP_CONNECT_CARD_STORAGE_KEY);
	} catch {
		return false;
	}
}

/** Remembers the answer, so the card is not shown again. Storage that refuses is ignored. */
export function answerSetupConnectCard(
	storage: SetupKeyValueStore | null | undefined,
	choice: SetupConnectChoice,
	now: number
): void {
	try {
		storage?.setItem(SETUP_CONNECT_CARD_STORAGE_KEY, JSON.stringify({ choice, at: now }));
	} catch {
		// Nothing kept: the card is hidden for this run of the wizard only.
	}
}

/**
 * Whether the wizard offers the card: only while it installs a server of the person's own
 * (`integrated`), never in the Timer or Agent apps, and only until it was answered.
 */
export function offersSetupConnectCard(input: {
	integrated: boolean;
	timerApp: boolean;
	agentApp: boolean;
	answered: boolean;
}): boolean {
	return input.integrated === true && !input.timerApp && !input.agentApp && !input.answered;
}
