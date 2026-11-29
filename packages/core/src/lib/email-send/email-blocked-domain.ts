const LEADING_AT = /^@+/;

/**
 * Whether an address is of a domain the platform never emails. The recipient's whole domain, read after its last
 * `@`, is compared in any case with each blocked domain: `marie@EXAMPLE.COM` is blocked when `example.com` is, while
 * `buyer@example.com.au` and `buyer@notexample.com`, which only contain it, are emailed.
 *
 * @param email The recipient's address.
 * @param blockedDomains The domains never emailed, each written with or without its leading `@`.
 */
export function isEmailOfBlockedDomain(email: string, blockedDomains: readonly string[]): boolean {
	const recipientDomain = emailDomainOf(email);
	return blockedDomains.some((blockedDomain) => normalizedDomain(blockedDomain) === recipientDomain);
}

function emailDomainOf(email: string): string {
	const atIndex = email.lastIndexOf('@');
	if (atIndex < 0) {
		return '';
	}
	return normalizedDomain(email.slice(atIndex + 1));
}

function normalizedDomain(domain: string): string {
	const lowerCased = domain.trim().toLowerCase();
	return lowerCased.replace(LEADING_AT, '');
}
