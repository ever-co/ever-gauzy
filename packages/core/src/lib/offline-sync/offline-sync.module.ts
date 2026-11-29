import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { OfflineException } from './offline-exception.entity';
import { OfflineOperation } from './offline-operation.entity';
import { OFFLINE_OPERATION_KINDS, OfflineOperationKindRegistry } from './offline-operation-kinds.registry';
import { MikroOrmOfflineExceptionRepository } from './repository/mikro-orm-offline-exception.repository';
import { MikroOrmOfflineOperationRepository } from './repository/mikro-orm-offline-operation.repository';
import { TypeOrmOfflineExceptionRepository } from './repository/type-orm-offline-exception.repository';
import { TypeOrmOfflineOperationRepository } from './repository/type-orm-offline-operation.repository';

/**
 * The platform's one offline sync: the log of the operations devices captured offline, the exceptions they
 * became, and the registry of the kinds the features contribute. A feature imports this module and registers its
 * kinds through `OFFLINE_OPERATION_KINDS`.
 */
@Module({
	imports: [
		TypeOrmModule.forFeature([OfflineOperation, OfflineException]),
		MikroOrmModule.forFeature([OfflineOperation, OfflineException])
	],
	providers: [
		OfflineOperationKindRegistry,
		{ provide: OFFLINE_OPERATION_KINDS, useExisting: OfflineOperationKindRegistry },
		TypeOrmOfflineOperationRepository,
		MikroOrmOfflineOperationRepository,
		TypeOrmOfflineExceptionRepository,
		MikroOrmOfflineExceptionRepository
	],
	exports: [
		OfflineOperationKindRegistry,
		OFFLINE_OPERATION_KINDS,
		TypeOrmOfflineOperationRepository,
		MikroOrmOfflineOperationRepository,
		TypeOrmOfflineExceptionRepository,
		MikroOrmOfflineExceptionRepository
	]
})
export class OfflineSyncModule {}
