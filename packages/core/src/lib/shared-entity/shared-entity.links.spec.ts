import { createHash } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { BaseEntityEnum } from '@gauzy/contracts';
import {
	asksForCode,
	hashedLinkToken,
	isHashedLinkToken,
	isLinkOpen,
	linkOptionsOf,
	plainLinkToken,
	SHARED_ENTITY_TOKEN_PREFIX,
	withoutLinkColumns
} from './shared-entity.links';

describe('shared entity link rules', () => {
	const NOW = new Date('2026-11-29T09:00:00Z');

	it('gives a link created while the feature is on a prefixed token, its SHA-256 and its first twelve characters', () => {
		const { token, tokenHash, tokenPrefix } = hashedLinkToken();

		expect(token).toMatch(new RegExp(`^${SHARED_ENTITY_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`));
		expect(tokenHash).toBe(createHash('sha256').update(token, 'utf8').digest('hex'));
		expect(tokenPrefix).toBe(token.slice(0, 12));
		expect(hashedLinkToken().token).not.toBe(token);
	});

	it('gives a link created while the feature is off its token alone, as every link had before', () => {
		expect(plainLinkToken('0123456789abcdef0123456789abcdef')).toEqual({
			token: '0123456789abcdef0123456789abcdef'
		});
	});

	it('looks a token up by its hash only when it has the shape of a hashed link token', () => {
		const { token, tokenHash } = hashedLinkToken();

		expect(isHashedLinkToken(token)).toBe(true);
		expect(isHashedLinkToken('0123456789abcdef0123456789abcdef')).toBe(false);
		expect(isHashedLinkToken(tokenHash)).toBe(false);
		expect(isHashedLinkToken(`${token}x`)).toBe(false);
		expect(isHashedLinkToken(undefined)).toBe(false);
	});

	it('opens a link that is neither revoked nor past its expiry, and one without expiry for good', () => {
		expect(isLinkOpen({ expiresAt: null, revokedAt: null }, NOW)).toBe(true);
		expect(isLinkOpen({}, new Date(8.64e15))).toBe(true);
		expect(isLinkOpen({ expiresAt: '2026-11-29T09:00:01Z' }, NOW)).toBe(true);
		expect(isLinkOpen({ expiresAt: '2026-11-29T09:00:00Z' }, NOW)).toBe(false);
		expect(isLinkOpen({ expiresAt: 'not a date' }, NOW)).toBe(false);
		expect(isLinkOpen({ revokedAt: '2026-11-28T09:00:00Z' }, NOW)).toBe(false);
	});

	it('asks for a code when the stored flag is set, whether as a boolean or as a stored 1', () => {
		expect(asksForCode({ requireCode: true })).toBe(true);
		expect(asksForCode({ requireCode: 1 })).toBe(true);
		expect(asksForCode({ requireCode: false })).toBe(false);
		expect(asksForCode({ requireCode: null })).toBe(false);
		expect(asksForCode({})).toBe(false);
	});

	it('reads the options of a new link: no expiry and no code unless stated, and an expiry only in the future', () => {
		const share = { entity: BaseEntityEnum.Invoice, entityId: 'invoice-1', shareRules: { fields: [] } };

		expect(linkOptionsOf(share, NOW)).toEqual({ expiresAt: null, requireCode: false, recipientEmailHash: null });
		expect(linkOptionsOf({ ...share, expiresAt: '2026-12-13T09:00:00Z', requireCode: true }, NOW)).toEqual({
			expiresAt: new Date('2026-12-13T09:00:00Z'),
			requireCode: true,
			recipientEmailHash: null
		});
		expect(() => linkOptionsOf({ ...share, expiresAt: '2026-11-28T09:00:00Z' }, NOW)).toThrow(BadRequestException);
		expect(() => linkOptionsOf({ ...share, expiresAt: 'next week' }, NOW)).toThrow(BadRequestException);
	});

	it('drops every link column from an input, and nothing else', () => {
		const input = {
			shareRules: { fields: ['invoiceNumber'] },
			sharedOptions: { note: 'For Acme' },
			tokenHash: 'a'.repeat(64),
			tokenPrefix: 'gzl_forged00',
			tokenEncrypted: 'sealed',
			expiresAt: null as Date | null,
			revokedAt: null as Date | null,
			viewCount: 99,
			lastViewedAt: NOW,
			requireCode: true,
			recipientEmailHash: 'b'.repeat(64)
		};

		expect(withoutLinkColumns(input)).toEqual({
			shareRules: { fields: ['invoiceNumber'] },
			sharedOptions: { note: 'For Acme' }
		});
	});
});
