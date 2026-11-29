import { Injectable, Optional } from '@nestjs/common';
import {
	ChangeSet,
	EntityManager,
	EntityMetadata,
	EntityName,
	EntityProperty,
	EventArgs,
	EventSubscriber,
	MikroORM,
	ReferenceKind
} from '@mikro-orm/core';
import { MultiORMEnum, getORMType } from '../core/utils';
import { EventOutboxService } from './event-outbox.service';
import { RecordChangeEventsGate } from './record-change-events.policy';
import {
	IRecordChange,
	RECORD_CHANGE_TYPES,
	RecordChangeAction,
	recordChangedFields,
	recordChangeTypeOf,
	recordUpdate
} from './record-change-types';

/** A record as an ORM event hands it over. */
type RecordRow = Record<string, unknown>;

/** The properties of an entity's metadata, by the name a change set keys them with. */
type RecordProperties = Record<string, EntityProperty<object> | undefined>;

/**
 * Appends the events {@link RecordChangeSubscriber} appends for TypeORM, for the MikroORM writes of the same record
 * types, in the transaction of the write.
 *
 * It sees what a flush writes: a creation, a change, and a removal, which MikroORM writes as the update of
 * `deletedAt` since every core entity is soft-deletable. `nativeUpdate`, `nativeDelete` and the query builder run no
 * hook, and append nothing.
 *
 * The hooks run while the flush writes, with the entity manager bound to the flush's transaction, or to the one the
 * caller opened, so an event is appended there, through a savepoint of its own: it commits with the write, and an
 * append that fails is undone alone. A flush in no transaction has committed its rows by then, and the event follows.
 *
 * It listens to these record types only, so a flush of any other entity runs none of it.
 */
@Injectable()
export class RecordChangeMikroOrmSubscriber implements EventSubscriber<object> {
	constructor(
		private readonly outbox: EventOutboxService,
		private readonly gate: RecordChangeEventsGate,
		@Optional() orm?: MikroORM
	) {
		// MikroORM maps the entities only under `DB_ORM=mikro-orm`, so only then does it write them.
		if (getORMType() === MultiORMEnum.MikroORM) {
			this.subscribeTo(orm?.em);
		}
	}

	/**
	 * Listens to the flushes of an entity manager and of every context forked from it afterwards: a transaction's
	 * fork copies the subscribers of its parent when it starts.
	 *
	 * @param em The root entity manager.
	 */
	subscribeTo(em: EntityManager | undefined): void {
		em?.getEventManager().registerSubscriber(this);
	}

	getSubscribedEntities(): EntityName<object>[] {
		return RECORD_CHANGE_TYPES.map((type) => type.entityName);
	}

	async afterCreate(args: EventArgs<object>): Promise<void> {
		const type = recordChangeTypeOf(args.meta?.tableName);
		if (!type) {
			return;
		}
		const record = args.entity as RecordRow;
		await this.record(args.em, { type, action: RecordChangeAction.CREATED, record, changedFields: [] });
	}

	async afterUpdate(args: EventArgs<object>): Promise<void> {
		const type = recordChangeTypeOf(args.meta?.tableName);
		if (!type || !args.changeSet) {
			return;
		}
		const changed = recordChangedFields(fieldsChangedBy(args.changeSet, args.meta));
		if (changed.length === 0) {
			return;
		}
		await this.record(args.em, recordUpdate(type, args.entity as RecordRow, changed));
	}

	async afterDelete(args: EventArgs<object>): Promise<void> {
		const type = recordChangeTypeOf(args.meta?.tableName);
		if (!type) {
			return;
		}
		const record = args.entity as RecordRow;
		await this.record(args.em, { type, action: RecordChangeAction.DELETED, record, changedFields: [] });
	}

	/**
	 * Appends the event of a change when something wants it, through a savepoint of the flush's transaction. The
	 * savepoint's context starts empty, so it flushes nothing of the write it tells of.
	 */
	private async record(em: EntityManager, change: IRecordChange): Promise<void> {
		const input = await this.gate.outboxInputFor(change);
		if (!input) {
			return;
		}
		try {
			await em.transactional((savepoint) => this.outbox.append(savepoint, input), { clear: true });
		} catch (error) {
			this.gate.appendFailed(input, error);
		}
	}
}

/**
 * The fields an update changed, named as TypeORM names them: a column by its property, and a relation this table
 * holds by its id column. Collections are written apart from the change set, and are left out.
 */
function fieldsChangedBy(changeSet: ChangeSet<object>, meta: EntityMetadata<object>): string[] {
	const properties = (meta?.properties ?? {}) as RecordProperties;
	return Object.keys(changeSet.payload ?? {}).flatMap((name) => fieldNamesOf(properties[name], name));
}

function fieldNamesOf(property: EntityProperty<object> | undefined, name: string): string[] {
	if (!property) {
		return [name];
	}
	const isColumn = property.kind === ReferenceKind.SCALAR || property.kind === ReferenceKind.EMBEDDED;
	if (isColumn) {
		return [property.name];
	}
	const isManyToOne = property.kind === ReferenceKind.MANY_TO_ONE;
	const isOwnedOneToOne = property.kind === ReferenceKind.ONE_TO_ONE && property.owner === true;
	if (isManyToOne || isOwnedOneToOne) {
		return [...(property.fieldNames ?? [])];
	}
	return [];
}
