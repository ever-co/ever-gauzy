import { BlockList, isIP } from 'node:net';
import { IPV6_TRACKER_PREFIX_GROUPS } from '../throttler/tracker';

/** The widest IPv6 prefix a visitor is told apart by, as the API throttle buckets IPv6 clients. */
const IPV6_CLIENT_PREFIX_BITS = IPV6_TRACKER_PREFIX_GROUPS * 16;

/**
 * True when the trap field holds anything: a person never sees the field, so only a program fills it in.
 *
 * @param value The submitted value of the trap field.
 */
export function isTrapFilled(value: unknown): boolean {
	if (value === undefined || value === null) {
		return false;
	}

	if (typeof value === 'string') {
		return value.trim() !== '';
	}

	return true;
}

/** The prefix length an entry's range is kept at, or `null` when it is no length. */
function prefixLengthOf(text: string): number | null {
	if (!/^\d{1,3}$/.test(text)) {
		return null;
	}

	return Number(text);
}

/**
 * Adds one IPv6 entry. Visitors are counted per /64 (one subscriber is routinely given a whole /64 and may
 * pick any address in it), so an address or a narrower range blocks its whole /64.
 */
function addIPv6Entry(list: BlockList, address: string, prefixLength: number | null): void {
	const givenLength = prefixLength ?? IPV6_CLIENT_PREFIX_BITS;
	const length = Math.min(givenLength, IPV6_CLIENT_PREFIX_BITS);

	list.addSubnet(address, length, 'ipv6');
}

/** Adds one IPv4 entry: an address, or a range with its prefix length. */
function addIPv4Entry(list: BlockList, address: string, prefixLength: number | null): void {
	if (prefixLength === null) {
		list.addAddress(address, 'ipv4');
		return;
	}

	list.addSubnet(address, prefixLength, 'ipv4');
}

/** Adds one entry of a policy's block list; an entry that is no address or range is skipped. */
function addBlockedEntry(list: BlockList, entry: string): void {
	const [address, prefix] = entry.trim().split('/');
	const family = isIP(address);
	const prefixLength = prefixLengthOf(prefix ?? '');
	const hasPrefix = prefix !== undefined;

	if (hasPrefix && prefixLength === null) {
		return;
	}

	if (family === 4) {
		const validLength = prefixLength === null || prefixLength <= 32;

		if (validLength) {
			addIPv4Entry(list, address, prefixLength);
		}
		return;
	}

	if (family === 6) {
		const validLength = prefixLength === null || prefixLength <= 128;

		if (validLength) {
			addIPv6Entry(list, address, prefixLength);
		}
	}
}

/**
 * The address a block list is checked with, from the visitor's throttle bucket: an IPv4 address, or the
 * network address of an IPv6 /64 (`2001:db8:0:0::/64` gives `2001:db8:0:0::`). `null` for the shared bucket
 * of a request no address could be resolved for.
 */
function addressOfTracker(tracker: string): { address: string; family: 'ipv4' | 'ipv6' } | null {
	const address = tracker.split('/')[0];
	const family = isIP(address);

	if (family === 4) {
		return { address, family: 'ipv4' };
	}

	if (family === 6) {
		return { address, family: 'ipv6' };
	}

	return null;
}

/**
 * True when the visitor's address is on the policy's block list.
 *
 * @param tracker The visitor's throttle bucket (`resolveThrottlerTracker`).
 * @param entries Addresses and ranges of the policy.
 */
export function isBlockedAddress(tracker: string, entries: readonly string[]): boolean {
	const visitor = addressOfTracker(tracker);

	if (visitor === null || entries.length === 0) {
		return false;
	}

	const list = new BlockList();

	for (const entry of entries) {
		addBlockedEntry(list, entry);
	}

	return list.check(visitor.address, visitor.family);
}

/** A domain as compared: trimmed, lower-cased, without a leading `@` or `.` and a trailing `.`. */
function normalizeDomain(domain: string): string {
	const lowerCased = domain.trim().toLowerCase();
	const withoutLeading = lowerCased.replace(/^[@.]+/, '');

	return withoutLeading.replace(/\.+$/, '');
}

/** The domain of an email address, normalized, or `null` when it has none. */
function domainOfEmail(email: string): string | null {
	const at = email.lastIndexOf('@');

	if (at < 0) {
		return null;
	}

	const domain = normalizeDomain(email.slice(at + 1));

	if (domain === '') {
		return null;
	}

	return domain;
}

/** True when `domain` is `blocked` or one of its sub-domains. */
function isWithinDomain(domain: string, blocked: string): boolean {
	return domain === blocked || domain.endsWith(`.${blocked}`);
}

/**
 * True when one of the email addresses belongs to a blocked domain or one of its sub-domains.
 *
 * @param emails The addresses the visitor entered.
 * @param blockedDomains Domains of the policy.
 */
export function hasBlockedDomain(emails: readonly string[], blockedDomains: readonly string[]): boolean {
	const normalized = blockedDomains.map(normalizeDomain);
	const blocked = normalized.filter((domain) => domain !== '');

	if (blocked.length === 0) {
		return false;
	}

	for (const email of emails) {
		const domain = domainOfEmail(String(email));

		if (domain === null) {
			continue;
		}

		if (blocked.some((entry) => isWithinDomain(domain, entry))) {
			return true;
		}
	}

	return false;
}
