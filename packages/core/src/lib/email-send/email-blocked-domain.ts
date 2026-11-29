const LEADING_AT = /^@+/;

/**
 * Whether an address is of a domain the platform never emails. The recipient's whole domain, read after the last
 * `@` of its address, is compared in any case with each blocked domain: `marie@EXAMPLE.COM` is blocked when
 * `example.com` is, while `buyer@example.com.au` and `buyer@notexample.com`, which only contain it, are emailed.
 * A recipient written with a display name (`"Marie" <marie@example.com>`) is read by the address inside its angle
 * brackets, whatever the name holds.
 *
 * @param email The recipient, a bare address or one written with a display name.
 * @param blockedDomains The domains never emailed, each written with or without its leading `@`.
 */
export function isEmailOfBlockedDomain(email: string, blockedDomains: readonly string[]): boolean {
	const recipientDomain = emailDomainOf(mailboxOf(email));
	return blockedDomains.some((blockedDomain) => normalizedDomain(blockedDomain) === recipientDomain);
}

function mailboxOf(recipient: string): string {
	const openIndex = recipient.lastIndexOf('<');
	if (openIndex < 0) {
		return recipient;
	}
	const closeIndex = recipient.indexOf('>', openIndex);
	if (closeIndex < 0) {
		return recipient;
	}
	return recipient.slice(openIndex + 1, closeIndex);
}

function emailDomainOf(address: string): string {
	const atIndex = address.lastIndexOf('@');
	if (atIndex < 0) {
		return '';
	}
	return normalizedDomain(address.slice(atIndex + 1));
}

function normalizedDomain(domain: string): string {
	const lowerCased = domain.trim().toLowerCase();
	return lowerCased.replace(LEADING_AT, '');
}
