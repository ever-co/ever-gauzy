import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import {
	ID,
	IOfflineExceptionFindInput,
	OFFLINE_OWNER_TYPE_MAX_LENGTH,
	OfflineExceptionStatus
} from '@gauzy/contracts';

/** The narrowing a list of offline exceptions accepts. The tenant and the organization come from the credential. */
export class OfflineExceptionQueryDTO implements IOfflineExceptionFindInput {
	@ApiPropertyOptional({ type: () => String, maxLength: OFFLINE_OWNER_TYPE_MAX_LENGTH, example: 'warehouse_task' })
	@IsOptional()
	@IsString()
	@MaxLength(OFFLINE_OWNER_TYPE_MAX_LENGTH)
	readonly ownerType?: string;

	@ApiPropertyOptional({ type: () => String, description: 'The record the exceptions were raised on.' })
	@IsOptional()
	@IsUUID()
	readonly ownerId?: ID;

	@ApiPropertyOptional({ enum: OfflineExceptionStatus })
	@IsOptional()
	@IsEnum(OfflineExceptionStatus)
	readonly status?: OfflineExceptionStatus;

	@ApiPropertyOptional({ type: () => Number, minimum: 1 })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	@Min(1)
	readonly take?: number;

	@ApiPropertyOptional({ type: () => Number, minimum: 0 })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	@Min(0)
	readonly skip?: number;
}
