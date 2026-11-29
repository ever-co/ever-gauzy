import { EventSubscriber } from 'typeorm';
import { BaseEntityEventSubscriber } from '@gauzy/core';
import { ItemCustomerCode } from './item-customer-code.entity';

/** The owner of a customer code, as a write states it. */
type CustomerCodeOwner = Pick<ItemCustomerCode, 'contactId' | 'contactGroupId'>;

/**
 * The `ownerKey` of a customer code's owner: `contact:<contactId>` for a customer, `group:<contactGroupId>` for a
 * customer group, or undefined when the write names neither.
 */
export function customerCodeOwnerKey(owner: CustomerCodeOwner): string | undefined {
	if (owner.contactId) {
		return `contact:${owner.contactId}`;
	}
	if (owner.contactGroupId) {
		return `group:${owner.contactGroupId}`;
	}
	return undefined;
}

/**
 * Derives `ownerKey` from the owner before every create and update, on TypeORM and MikroORM, so a write that
 * reassigns a code to another owner moves its key too. A write that names no owner (an update of the code alone)
 * keeps the key the row has.
 */
@EventSubscriber()
export class ItemCustomerCodeSubscriber extends BaseEntityEventSubscriber<ItemCustomerCode> {
	listenTo() {
		return ItemCustomerCode;
	}

	async beforeEntityCreate(entity: ItemCustomerCode): Promise<void> {
		this.deriveOwnerKey(entity);
	}

	async beforeEntityUpdate(entity: ItemCustomerCode): Promise<void> {
		this.deriveOwnerKey(entity);
	}

	private deriveOwnerKey(entity: ItemCustomerCode): void {
		const ownerKey = customerCodeOwnerKey(entity);
		if (ownerKey === undefined) {
			return;
		}
		entity.ownerKey = ownerKey;
	}
}
