import { Injectable } from '@nestjs/common';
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
	 * @param clientOperationId The id the device made for the operation.
	 * @returns The operation the id names in the tenant, or null when it was never received.
	 */
	async findByClientOperationId(clientOperationId: string): Promise<OfflineOperation | null> {
		const [operation] = await this.find({ where: { clientOperationId }, take: 1 });
		return operation ?? null;
	}
}
