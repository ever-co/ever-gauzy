import { Injectable } from '@nestjs/common';
import { IsNull, LessThan } from 'typeorm';
import { TenantAwareCrudService } from '../core/crud';
import { OfflineOperation } from './offline-operation.entity';
import { MikroOrmOfflineOperationRepository } from './repository/mikro-orm-offline-operation.repository';
import { TypeOrmOfflineOperationRepository } from './repository/type-orm-offline-operation.repository';

/** The log of the offline operations received, scoped to the caller's tenant. */
@Injectable()
export class OfflineOperationService extends TenantAwareCrudService<OfflineOperation> {
	constructor(
		readonly typeOrmOfflineOperationRepository: TypeOrmOfflineOperationRepository,
		readonly mikroOrmOfflineOperationRepository: MikroOrmOfflineOperationRepository
	) {
		super(typeOrmOfflineOperationRepository, mikroOrmOfflineOperationRepository);
	}

	/**
	 * The id is unique in the tenant, so it is looked up across the tenant's organizations: the caller compares the
	 * operation's organization with its own before it answers anything about it.
	 *
	 * @param clientOperationId The id the device made for the operation.
	 * @returns The operation the id names in the tenant, or null when it was never received.
	 */
	async findByClientOperationId(clientOperationId: string): Promise<OfflineOperation | null> {
		return this.withoutOrganizationBoundary(async () => {
			const [operation] = await this.find({ where: { clientOperationId }, take: 1 });
			return operation ?? null;
		});
	}

	/**
	 * Whether the device queued an earlier operation on the same owner that is still not settled. Sequences order one
	 * device's queue, so they are compared for that device only.
	 *
	 * @param operation The owner, the device and the position of the operation about to be applied.
	 * @returns True when an earlier operation of that queue was received and not settled.
	 */
	async hasUnsettledBefore(
		operation: Pick<OfflineOperation, 'ownerType' | 'ownerId' | 'deviceId' | 'sequence'>
	): Promise<boolean> {
		const unsettled = await this.count({
			where: {
				ownerType: operation.ownerType,
				ownerId: operation.ownerId,
				deviceId: operation.deviceId,
				sequence: LessThan(operation.sequence),
				outcome: IsNull()
			}
		});
		return unsettled > 0;
	}
}
