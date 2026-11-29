import { isEmailOfBlockedDomain } from './email-blocked-domain';

describe('isEmailOfBlockedDomain', () => {
	const blockedDomains = ['@example.com'];

	it.each(['marie@example.com', 'MARIE@EXAMPLE.COM', 'Marie@Example.Com', ' marie@example.com '])(
		'blocks %s, whose whole domain is a blocked one',
		(email) => {
			expect(isEmailOfBlockedDomain(email, blockedDomains)).toBe(true);
		}
	);

	it.each([
		'buyer@example.com.au',
		'buyer@notexample.com',
		'buyer@mail.example.com',
		'example.com',
		'buyer@acme.test'
	])('emails %s, whose domain is not a blocked one', (email) => {
		expect(isEmailOfBlockedDomain(email, blockedDomains)).toBe(false);
	});

	it('reads the domain after the last @ of an address that has two', () => {
		expect(isEmailOfBlockedDomain('"marie@acme.test"@example.com', blockedDomains)).toBe(true);
		expect(isEmailOfBlockedDomain('"marie@example.com"@acme.test', blockedDomains)).toBe(false);
	});

	it('reads a blocked domain written without its @, or in capitals', () => {
		expect(isEmailOfBlockedDomain('marie@example.com', ['example.com'])).toBe(true);
		expect(isEmailOfBlockedDomain('marie@example.com', ['@EXAMPLE.COM'])).toBe(true);
	});

	it('blocks nothing when no domain is blocked', () => {
		expect(isEmailOfBlockedDomain('marie@example.com', [])).toBe(false);
	});
});
