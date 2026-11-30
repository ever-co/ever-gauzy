/**
 * This instance, as far as the process can name itself: its host and its process id.
 *
 * The runner records it on every attempt it opens, so a process that reports on itself elsewhere (a heartbeat, the
 * request it took) names itself with the same value and its rows can be matched with its runs.
 *
 * @returns `<host>:<pid>`.
 */
export function schedulerNodeId(): string {
	return `${process.env['HOSTNAME'] ?? process.env['COMPUTERNAME'] ?? 'unknown-host'}:${process.pid}`;
}
