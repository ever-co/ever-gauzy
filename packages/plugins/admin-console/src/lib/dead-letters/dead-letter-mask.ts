import { JsonData } from '@gauzy/contracts';
import { createSensitiveParameterMatcher, REDACTED_VALUE } from '@gauzy/core';

/** How deep a payload is read; a value nested deeper is masked whole. */
const MAX_MASK_DEPTH = 32;

/** The field names whose values the request log redacts: tokens, passwords, keys, cookies, email addresses. */
const isSensitiveField = createSensitiveParameterMatcher();

function isPlainObject(value: unknown): value is Record<string, unknown> {
	const isObject = typeof value === 'object' && value !== null;
	return isObject && !Array.isArray(value);
}

function parsedJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** A JSON column that came back as its text, read as the object or list it holds; any other value as it is. */
function storedValueOf(value: unknown): unknown {
	if (typeof value !== 'string') {
		return value;
	}
	const parsed = parsedJson(value);
	const isStructured = typeof parsed === 'object' && parsed !== null;
	if (isStructured) {
		return parsed;
	}
	return value;
}

function maskValue(value: unknown, depth: number): unknown {
	if (depth > MAX_MASK_DEPTH) {
		return REDACTED_VALUE;
	}
	if (Array.isArray(value)) {
		return value.map((item) => maskValue(item, depth + 1));
	}
	if (isPlainObject(value)) {
		return maskObject(value, depth);
	}
	return value;
}

function maskObject(value: Record<string, unknown>, depth: number): Record<string, unknown> {
	const masked: Record<string, unknown> = {};
	for (const [field, item] of Object.entries(value)) {
		masked[field] = maskField(field, item, depth);
	}
	return masked;
}

function maskField(field: string, value: unknown, depth: number): unknown {
	if (isSensitiveField(field)) {
		return REDACTED_VALUE;
	}
	return maskValue(value, depth + 1);
}

/**
 * A dead letter's payload or failure detail as the operator reads it: the value of every field whose name marks a
 * secret or personal data is replaced, by the words the request log redacts with. The stored row is never changed,
 * because a replay hands the payload back to its queue whole.
 *
 * @param value The stored payload or metadata.
 * @returns The same value with the sensitive fields masked, or null when there is none.
 */
export function maskDeadLetterJson(value: JsonData | null | undefined): JsonData | null {
	const isAbsent = value === null || value === undefined;
	if (isAbsent) {
		return null;
	}
	return maskValue(storedValueOf(value), 0) as JsonData;
}

/**
 * The size of a stored payload: the bytes of its JSON text.
 *
 * @param payload The stored payload.
 */
export function payloadSizeOf(payload: JsonData | null | undefined): number {
	const isAbsent = payload === null || payload === undefined;
	if (isAbsent) {
		return 0;
	}
	if (typeof payload === 'string') {
		return Buffer.byteLength(payload, 'utf8');
	}
	return Buffer.byteLength(JSON.stringify(payload), 'utf8');
}
