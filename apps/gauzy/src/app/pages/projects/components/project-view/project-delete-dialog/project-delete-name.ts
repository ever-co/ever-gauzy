/** A name as it is read: spaces in a row show as one, and the ones around it do not show. */
const shownName = (name: string): string => (name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

/** Whether a typed name is the project's, letter for letter: the case matters, spaces that do not show do not. */
export function isSameName(typed: string, name: string): boolean {
	const expected = shownName(name);
	return !!expected && shownName(typed) === expected;
}
