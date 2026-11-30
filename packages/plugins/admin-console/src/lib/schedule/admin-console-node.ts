import { schedulerNodeId } from '@gauzy/scheduler';

/** The token of this process's name in the console's rows: its heartbeat and the requests it takes. */
export const ADMIN_CONSOLE_NODE_ID = 'ADMIN_CONSOLE_NODE_ID';

/** The longest name the ledger, the heartbeat and the run request columns hold. */
const NODE_ID_LENGTH = 128;

/**
 * This process's name as the run ledger stores it on the runs it opens (the ledger keeps the first 128 characters),
 * so the console's rows and the process's runs match.
 */
export function adminConsoleNodeId(): string {
	return schedulerNodeId().slice(0, NODE_ID_LENGTH);
}
