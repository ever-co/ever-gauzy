import { Injectable } from '@nestjs/common';
import { ID } from '@gauzy/contracts';
import { TenantAwareCrudService } from '../core/crud';
import { OfflineException } from './offline-exception.entity';
import { MikroOrmOfflineExceptionRepository } from './repository/mikro-orm-offline-exception.repository';
import { TypeOrmOfflineExceptionRepository } from './repository/type-orm-offline-exception.repository';

/** The offline exceptions waiting for a choice, scoped to the caller's tenant. */
@Injectable()
export class OfflineExceptionService extends TenantAwareCrudService<OfflineException> {
	constructor(
		readonly typeOrmOfflineExceptionRepository: TypeOrmOfflineExceptionRepository,
		readonly mikroOrmOfflineExceptionRepository: MikroOrmOfflineExceptionRepository
	) {
		super(typeOrmOfflineExceptionRepository, mikroOrmOfflineExceptionRepository);
	}

	/**
	 * @param operationId The operation the exception was raised for.
	 * @returns The exception, or null when the operation raised none.
	 */
	async findByOperationId(operationId: ID): Promise<OfflineException | null> {
		const [exception] = await this.find({ where: { operationId }, take: 1 });
		return exception ?? null;
	}
}
