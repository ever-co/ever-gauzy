import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
	ArrayMaxSize,
	ArrayMinSize,
	IsArray,
	IsDateString,
	IsInt,
	IsNotEmpty,
	IsObject,
	IsOptional,
	IsString,
	IsUUID,
	Length,
	Matches,
	Max,
	MaxLength,
	Min,
	NotContains,
	ValidateNested
} from 'class-validator';
import {
	ID,
	IOfflineOperationInput,
	IOfflineSyncBatchInput,
	OFFLINE_CLIENT_OPERATION_ID_MAX_LENGTH,
	OFFLINE_CLIENT_OPERATION_ID_MIN_LENGTH,
	OFFLINE_DEVICE_ID_MAX_LENGTH,
	OFFLINE_OPERATION_KIND_MAX_LENGTH,
	OFFLINE_SYNC_MAX_BATCH_SIZE
} from '@gauzy/contracts';

/** The largest value the `sequence` column holds. */
const MAX_SEQUENCE = 2_147_483_647;

/** A date and a time with its zone (`Z` or an offset), so the moment does not depend on the server's zone. */
const ZONED_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * No whitespace in a client operation id. A MySQL server without a NO PAD binary collation stores the id under
 * `utf8mb4_bin`, which compares it without its trailing spaces, so `scan-1` and `scan-1 ` would be one id there.
 */
const NO_WHITESPACE = /^\S+$/;

/** PostgreSQL stores no NUL character in a text column, so an id holding one could never be stored or looked up. */
const NUL = '\u0000';

/** What the two checks of a client operation id accept, as the API description states it. */
const CLIENT_OPERATION_ID_PATTERN = '^[^\\s\\u0000]+$';

function NotContainsNul(): PropertyDecorator {
	return NotContains(NUL, { message: '$property must not contain a NUL character' });
}

/** One action a device captured offline. */
export class OfflineOperationDTO implements IOfflineOperationInput {
	@ApiProperty({
		type: () => String,
		minLength: OFFLINE_CLIENT_OPERATION_ID_MIN_LENGTH,
		maxLength: OFFLINE_CLIENT_OPERATION_ID_MAX_LENGTH,
		pattern: CLIENT_OPERATION_ID_PATTERN,
		description:
			'Made by the device and unique in the tenant, without whitespace or NUL; the same id sent again is the same operation.'
	})
	@IsString()
	@Length(OFFLINE_CLIENT_OPERATION_ID_MIN_LENGTH, OFFLINE_CLIENT_OPERATION_ID_MAX_LENGTH)
	@Matches(NO_WHITESPACE, { message: 'clientOperationId must not contain spaces or other whitespace' })
	@NotContainsNul()
	readonly clientOperationId: string;

	@ApiProperty({ type: () => String, maxLength: OFFLINE_OPERATION_KIND_MAX_LENGTH, example: 'warehouse.pick' })
	@IsString()
	@IsNotEmpty()
	@MaxLength(OFFLINE_OPERATION_KIND_MAX_LENGTH)
	readonly kind: string;

	@ApiProperty({ type: () => String, description: 'The record the operation works on.' })
	@IsUUID()
	readonly ownerId: ID;

	@ApiProperty({ type: () => Number, minimum: 0, description: 'Position in the device queue.' })
	@IsInt()
	@Min(0)
	@Max(MAX_SEQUENCE)
	readonly sequence: number;

	@ApiPropertyOptional({ type: () => Object, description: 'What was captured; each kind validates its own.' })
	@IsOptional()
	@IsObject()
	readonly payload?: Record<string, unknown>;

	@ApiProperty({ type: () => String, format: 'date-time', description: 'When the action happened on the device.' })
	@IsDateString({ strict: true })
	@Matches(ZONED_DATE_TIME, { message: 'capturedAt must be a date and time with its time zone' })
	readonly capturedAt: string;
}

/** The operations one device sends in one upload. */
export class OfflineSyncBatchDTO implements IOfflineSyncBatchInput {
	@ApiProperty({
		type: () => String,
		maxLength: OFFLINE_DEVICE_ID_MAX_LENGTH,
		description: 'The device that queued the operations, without NUL.'
	})
	@IsString()
	@IsNotEmpty()
	@MaxLength(OFFLINE_DEVICE_ID_MAX_LENGTH)
	@NotContainsNul()
	readonly deviceId: string;

	@ApiProperty({ type: () => [OfflineOperationDTO], maxItems: OFFLINE_SYNC_MAX_BATCH_SIZE })
	@IsArray()
	@ArrayMinSize(1)
	@ArrayMaxSize(OFFLINE_SYNC_MAX_BATCH_SIZE)
	@IsObject({ each: true })
	@ValidateNested({ each: true })
	@Type(() => OfflineOperationDTO)
	readonly operations: OfflineOperationDTO[];
}
