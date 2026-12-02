/**
 * What the operator reads of a dead letter's payload: every field whose name marks a secret or personal data is
 * masked, at any depth, and so is every text that holds one, and the stored value a replay hands back to its queue is
 * left whole.
 *
 * `@gauzy/core` is the request log's field matcher, which the mask reads by: its barrel boots the whole application.
 */
jest.mock('@gauzy/core', () => jest.requireActual('@gauzy/core/src/lib/logger/http-request-logger/redact-request-url'));

import { REDACTED_VALUE } from '@gauzy/core';
import { maskDeadLetterJson, maskDeadLetterText, payloadSizeOf } from './dead-letter-mask';

const PAYLOAD = {
	tenantId: '11111111-1111-4111-8111-111111111111',
	documentId: '44444444-4444-4444-8444-444444444444',
	accessToken: 'tok_live_1234567890',
	recipient: { name: 'Marie', email: 'marie@example.com', password: 'hunter2' },
	attachments: [{ fileName: 'invoice.pdf', signedUrlSignature: 'abc123' }],
	headers: { Authorization: 'Bearer abc.def.ghi', 'X-Request-Id': 'req-7' }
};

describe('maskDeadLetterJson', () => {
	it('masks every secret or personal field at any depth, lists included, and keeps the rest', () => {
		expect(maskDeadLetterJson(PAYLOAD)).toEqual({
			tenantId: '11111111-1111-4111-8111-111111111111',
			documentId: '44444444-4444-4444-8444-444444444444',
			accessToken: REDACTED_VALUE,
			recipient: { name: 'Marie', email: REDACTED_VALUE, password: REDACTED_VALUE },
			attachments: [{ fileName: 'invoice.pdf', signedUrlSignature: REDACTED_VALUE }],
			headers: { Authorization: REDACTED_VALUE, 'X-Request-Id': 'req-7' }
		});
	});

	it('masks a text that holds an email address, a JWT, or JSON or a URL with a secret in it, whatever its field', () => {
		const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJtYXJpZSJ9.c2lnbmF0dXJl';
		const payload = {
			to: 'marie@example.com',
			recipients: ['zoe@example.com', 'Ops team'],
			note: `Retry with ${jwt}`,
			callback: 'https://hooks.acme.example/orders?token=abc123',
			body: '{"apiKey":"k-1"}',
			target: 'https://hooks.acme.example/orders',
			subject: 'Invoice 42 is due'
		};

		expect(maskDeadLetterJson(payload)).toEqual({
			to: REDACTED_VALUE,
			recipients: [REDACTED_VALUE, 'Ops team'],
			note: REDACTED_VALUE,
			callback: REDACTED_VALUE,
			body: REDACTED_VALUE,
			target: 'https://hooks.acme.example/orders',
			subject: 'Invoice 42 is due'
		});
		expect(maskDeadLetterJson('marie@example.com')).toBe(REDACTED_VALUE);
	});

	it('masks a failure message by the same rule, and keeps one that holds nothing sensitive', () => {
		expect(maskDeadLetterText('Error: no mailbox for marie@example.com')).toBe(REDACTED_VALUE);
		expect(maskDeadLetterText('connect ECONNREFUSED 10.0.0.7:443')).toBe('connect ECONNREFUSED 10.0.0.7:443');
		expect(maskDeadLetterText(null)).toBeNull();
	});

	it('leaves the stored payload whole, as a replay hands it back to the queue', () => {
		const stored = JSON.parse(JSON.stringify(PAYLOAD));

		maskDeadLetterJson(stored);

		expect(stored).toEqual(PAYLOAD);
	});

	it('reads a payload that came back as its JSON text, and keeps a plain text as it is', () => {
		expect(maskDeadLetterJson('{"apiKey":"k-1","queue":"inbox"}')).toEqual({
			apiKey: REDACTED_VALUE,
			queue: 'inbox'
		});
		expect(maskDeadLetterJson('recompute totals')).toBe('recompute totals');
		expect(maskDeadLetterJson(null)).toBeNull();
		expect(maskDeadLetterJson(undefined)).toBeNull();
	});

	it('masks whole a value nested deeper than it reads', () => {
		let deep: Record<string, unknown> = { leaf: 'visible' };
		for (let level = 0; level < 40; level++) {
			deep = { next: deep };
		}

		const masked = JSON.stringify(maskDeadLetterJson(deep));

		expect(masked).not.toContain('visible');
		expect(masked).toContain(REDACTED_VALUE);
	});
});

describe('payloadSizeOf', () => {
	it('counts the bytes of the JSON text the payload is stored as', () => {
		expect(payloadSizeOf({ name: 'Zoë' })).toBe(Buffer.byteLength('{"name":"Zoë"}', 'utf8'));
		expect(payloadSizeOf('{"a":1}')).toBe(7);
		expect(payloadSizeOf(null)).toBe(0);
	});
});
