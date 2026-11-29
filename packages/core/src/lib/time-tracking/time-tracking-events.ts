import { DataSource } from 'typeorm';
import { IOutboxWriteInput } from '@gauzy/contracts';
import { MultiORMEnum, getORMType } from '../core/utils';
import { EventOutboxService } from '../event-outbox/event-outbox.service';
import { locksRowsForChange } from './time-log/time-log-history.writer';

/** The manager an outbox row is appended through: a TypeORM or a MikroORM one (see `EventOutboxService.append`). */
export type OutboxAppendManager = Parameters<EventOutboxService['append']>[0];

/**
 * Whether a time-tracking event is appended in the transaction of its write: the write and the outbox go through
 * TypeORM, on a database that locks rows. Otherwise it is appended right after the write, in a transaction of its own
 * ({@link appendInTransactionOfItsOwn}).
 */
export function appendsEventsWithinWrites(): boolean {
	return getORMType() === MultiORMEnum.TypeORM && locksRowsForChange();
}

/**
 * Appends outbox rows one after the other, through the manager they are handed.
 *
 * @param outbox The outbox.
 * @param manager The manager of the transaction (or savepoint) the rows are written in.
 * @param inputs The rows.
 */
export async function appendEach(
	outbox: EventOutboxService,
	manager: OutboxAppendManager,
	inputs: readonly IOutboxWriteInput[]
): Promise<void> {
	for (const input of inputs) {
		await outbox.append(manager, input);
	}
}

/**
 * Appends through the ORM `DB_ORM` configures (under MikroORM the outbox's TypeORM entity maps its base columns
 * only, so the row is written through MikroORM), in a transaction of its own.
 *
 * @param outbox The outbox.
 * @param dataSource The TypeORM data source, if there is one: without it, and outside MikroORM, nothing is written.
 * @param inputs The rows, written in one transaction.
 */
export async function appendInTransactionOfItsOwn(
	outbox: EventOutboxService,
	dataSource: DataSource | undefined,
	inputs: readonly IOutboxWriteInput[]
): Promise<void> {
	if (getORMType() === MultiORMEnum.MikroORM) {
		const em = outbox.mikroOrmEventOutboxRepository?.getEntityManager?.();
		if (em) {
			await em.fork().transactional((transaction) => appendEach(outbox, transaction as never, inputs));
			return;
		}
	}
	if (!dataSource) {
		return;
	}
	await dataSource.manager.transaction((manager) => appendEach(outbox, manager, inputs));
}
