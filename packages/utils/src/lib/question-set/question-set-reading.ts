/**
 * Reading a definition or answers as they arrive: from a database, a form or an API body. Only own properties are
 * read, so nothing is reached through a prototype, and a list or an object is measured before it is walked.
 */

/**
 * @param value Anything.
 * @returns True for an object holding fields: not null, not a list.
 */
export function isFieldHolder(value: unknown): value is Readonly<Record<string, unknown>> {
	if (value === null || typeof value !== 'object') {
		return false;
	}

	return !Array.isArray(value);
}

/**
 * @param holder An object, or a list.
 * @param name A field name, or the index of a slot.
 * @returns The value the holder has of its own under that name, or undefined.
 */
export function ownField(holder: object, name: string): unknown {
	if (!Object.prototype.hasOwnProperty.call(holder, name)) {
		return undefined;
	}

	return (holder as Record<string, unknown>)[name];
}

/**
 * @param list A list.
 * @param index A slot.
 * @returns What the list holds itself in that slot; a hole reads as undefined.
 */
export function ownSlot(list: readonly unknown[], index: number): unknown {
	return ownField(list, String(index));
}

/**
 * @param holder An object.
 * @param limit The most names to read.
 * @returns Its own enumerable names, in order, or null when it has more than the limit: the walk stops there, so an
 * object of any size costs at most the limit.
 */
export function boundedOwnNames(holder: object, limit: number): string[] | null {
	const names: string[] = [];

	for (const name in holder) {
		if (!Object.prototype.hasOwnProperty.call(holder, name)) {
			continue;
		}

		if (names.length === limit) {
			return null;
		}

		names.push(name);
	}

	return names;
}

/**
 * @param value Anything.
 * @param lowest The lowest value accepted.
 * @param highest The highest value accepted.
 * @returns True for a whole number from the lowest to the highest.
 */
export function isWholeNumberWithin(value: unknown, lowest: number, highest: number): value is number {
	if (typeof value !== 'number' || !Number.isInteger(value)) {
		return false;
	}

	return value >= lowest && value <= highest;
}
