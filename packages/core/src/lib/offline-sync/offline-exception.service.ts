import { Injectable, NotFoundException } from '@nestjs/common';
import { IsNull, UpdateResult } from 'typeorm';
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

	/**
	 * Records the choice picked for an exception, unless a choice is recorded already: an attempt taken over once its
	 * lease went stale can still be running, and the first choice recorded stays the exception's choice.
	 *
	 * @param id The exception.
	 * @param choice The choice and who picked it.
	 * @returns False when a choice was recorded already, and nothing was written.
	 */
	async chooseIfUnchosen(
		id: ID,
		choice: Pick<OfflineException, 'resolution' | 'resolvedByUserId'>
	): Promise<boolean> {
		try {
			const written = await this.update({ id, resolution: IsNull() }, choice);
			return (written as UpdateResult).affected !== 0;
		} catch (error) {
			if (error instanceof NotFoundException) {
				return false;
			}
			throw error;
		}
	}
}
