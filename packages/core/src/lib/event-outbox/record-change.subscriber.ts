import { Injectable, Optional } from '@nestjs/common';
import { IOutboxWriteInput } from '@gauzy/contracts';
import {
	DataSource,
	EntityManager,
	EntitySubscriberInterface,
	InsertEvent,
	ObjectLiteral,
	QueryRunner,
	RecoverEvent,
	RemoveEvent,
	SoftRemoveEvent,
	TransactionRollbackEvent,
	UpdateEvent
} from 'typeorm';
import { endsTransaction } from './ends-transaction';
import { EventOutboxService } from './event-outbox.service';
import { RecordChangeEventsGate } from './record-change-events.policy';
import {
	IRecordChange,
	RecordChangeAction,
	recordChangedFields,
	recordRestoration,
	recordUpdate
} from './record-change-types';

/** A record as an ORM event hands it over. */
type RecordRow = Record<string, unknown>;

/**
 * Appends `<record_type>.created`, `.updated` and `.deleted` for the TypeORM writes of the record types of
 * `record-change-types.ts`, in the transaction of the write.
 *
 * It sees the writes that name their record: `save`, `insert`, `remove`, `softRemove` and `recover`. A statement
 * that names its rows by a criteria (`update`, `delete`, `softDelete` of a repository or a query builder) hands it no
 * record, and appends nothing.
 *
 * A write of any other table costs a lookup by table name, and a write of one of these types with no consumer
 * registered for the event and no policy bound costs that check more: nothing is read or written.
 */
@Injectable()
export class RecordChangeSubscriber implements EntitySubscriberInterface<ObjectLiteral> {
	/** The append last queued on each query runner (see {@link inTurn}). */
	private readonly turns = new WeakMap<QueryRunner, Promise<void>>();

	constructor(
		private readonly outbox: EventOutboxService,
		private readonly gate: RecordChangeEventsGate,
		@Optional() dataSource?: DataSource
	) {
		this.subscribeTo(dataSource);
	}

	/**
	 * Listens to the writes of a data source. TypeORM writes under both `DB_ORM` settings, so it always listens.
	 *
	 * @param dataSource The data source.
	 */
	subscribeTo(dataSource: DataSource | undefined): void {
		const subscribers = dataSource?.subscribers;
		if (!Array.isArray(subscribers) || subscribers.includes(this)) {
			return;
		}
		subscribers.push(this);
	}

	async afterInsert(event: InsertEvent<ObjectLiteral>): Promise<void> {
		const type = this.gate.watchedTypeOf(event.metadata?.tableName);
		if (!type || !event.entity) {
			return;
		}
		const record = recordAsWritten(event.entity, idRow(event.entityId));
		await this.record(event.manager, { type, action: RecordChangeAction.CREATED, record, changedFields: [] });
	}

	async afterUpdate(event: UpdateEvent<ObjectLiteral>): Promise<void> {
		const type = this.gate.watchedTypeOf(event.metadata?.tableName);
		// A statement-level update loads no row, so it names no record.
		if (!type || !event.databaseEntity) {
			return;
		}
		const changed = recordChangedFields(fieldsChangedBy(event));
		if (changed.length === 0) {
			return;
		}
		const record = recordAsWritten(event.databaseEntity, event.entity);
		await this.record(event.manager, recordUpdate(type, record, changed));
	}

	async afterRemove(event: RemoveEvent<ObjectLiteral>): Promise<void> {
		await this.recordDeletion(event);
	}

	async afterSoftRemove(event: SoftRemoveEvent<ObjectLiteral>): Promise<void> {
		await this.recordDeletion(event);
	}

	async afterRecover(event: RecoverEvent<ObjectLiteral>): Promise<void> {
		const type = this.gate.watchedTypeOf(event.metadata?.tableName);
		if (!type || !event.entity) {
			return;
		}
		await this.record(event.manager, recordRestoration(type, removedRecordOf(event)));
	}

	/**
	 * Ends what a runner's appends kept of a failure that ended its transaction (see {@link inTurn}), once that
	 * transaction is rolled back: the runner's next transaction appends anew.
	 */
	afterTransactionRollback(event: TransactionRollbackEvent): void {
		const runner = event.queryRunner;
		if (!runner.isTransactionActive) {
			this.turns.delete(runner);
		}
	}

	private async recordDeletion(event: RemoveEvent<ObjectLiteral>): Promise<void> {
		const type = this.gate.watchedTypeOf(event.metadata?.tableName);
		// A statement-level delete hands over no entity.
		if (!type || !event.entity) {
			return;
		}
		const record = removedRecordOf(event);
		await this.record(event.manager, { type, action: RecordChangeAction.DELETED, record, changedFields: [] });
	}

	/**
	 * Appends the event of a change when something wants it, after the appends already queued on its query runner. The
	 * turn is taken before the gate is asked, while the write's listeners are being started: a change queued behind a
	 * failure that ended the transaction then fails with it, however late the policy answers.
	 */
	private async record(manager: EntityManager, change: IRecordChange): Promise<void> {
		await this.inTurn(manager.queryRunner, () => this.appendIfWanted(manager, change));
	}

	private async appendIfWanted(manager: EntityManager, change: IRecordChange): Promise<void> {
		const input = await this.gate.outboxInputFor(change);
		if (!input) {
			return;
		}
		await this.append(manager, input);
	}

	/**
	 * Runs an append once the ones queued before it on the same query runner have ended. TypeORM runs the listeners of a
	 * batch write together, while the savepoints of one runner must open and close in stack order: two opened at once
	 * take one name, and the runner's depth no longer matches them.
	 *
	 * An append that failed alone lets the next one run. One whose failure ended the transaction fails the appends
	 * queued behind it with that failure, so they fail their writes rather than run, and commit, outside it.
	 */
	private inTurn(runner: QueryRunner | undefined, append: () => Promise<void>): Promise<void> {
		if (!runner) {
			return append();
		}
		const previous = this.turns.get(runner) ?? Promise.resolve();
		const turn = previous.then(append);
		this.turns.set(runner, tailAfter(turn));
		return turn;
	}

	/**
	 * Appends through a savepoint when the write runs in a transaction, so the event commits with the write and an
	 * append that fails is undone alone.
	 */
	private async append(manager: EntityManager, input: IOutboxWriteInput): Promise<void> {
		try {
			if (manager.queryRunner?.isTransactionActive) {
				await manager.transaction((savepoint) => this.outbox.append(savepoint, input));
				return;
			}
			await this.outbox.append(manager, input);
		} catch (error) {
			this.gate.appendFailed(input, error);
		}
	}
}

/**
 * What the next append on a runner waits for: the end of this one, which rejects only with a failure that ended the
 * transaction. That rejection is marked handled, so it is no unhandled rejection when nothing is queued behind it.
 */
function tailAfter(turn: Promise<void>): Promise<void> {
	const tail = turn.catch(keepIfTransactionEnded);
	tail.catch(() => undefined);
	return tail;
}

function keepIfTransactionEnded(error: unknown): void {
	if (endsTransaction(error)) {
		throw error;
	}
}

/**
 * The record as a write left it: the stored row with the written values over it, a value left undefined keeping
 * the stored one.
 */
function recordAsWritten(...sources: Array<ObjectLiteral | null | undefined>): RecordRow {
	const record: RecordRow = {};
	for (const source of sources) {
		for (const [field, value] of Object.entries(source ?? {})) {
			if (value !== undefined) {
				record[field] = value;
			}
		}
	}
	return record;
}

/** A removed record: TypeORM clears the entity's id once it is removed, and keeps it on the event. */
function removedRecordOf(event: RemoveEvent<ObjectLiteral>): RecordRow {
	return recordAsWritten(event.databaseEntity, event.entity, idRow(event.entityId));
}

/** The id an event names, which TypeORM gives as the value itself for a single primary column. */
function idRow(entityId: unknown): ObjectLiteral | undefined {
	if (typeof entityId === 'string') {
		return { id: entityId };
	}
	if (entityId && typeof entityId === 'object') {
		return { id: (entityId as ObjectLiteral).id };
	}
	return undefined;
}

/**
 * The fields an update changed: its columns, and the id column of each relation it changed that this table holds.
 * Collections are left out, as MikroORM reports none in an update.
 */
function fieldsChangedBy(event: UpdateEvent<ObjectLiteral>): string[] {
	const columns = event.updatedColumns.map((column) => column.propertyName);
	const ownedRelations = event.updatedRelations.filter(
		(relation) => relation.isManyToOne || relation.isOneToOneOwner
	);
	const joinColumns = ownedRelations.flatMap((relation) => relation.joinColumns.map((column) => column.propertyName));
	return [...columns, ...joinColumns];
}
