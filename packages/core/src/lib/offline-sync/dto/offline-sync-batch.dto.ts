import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, TransformFnParams, Type } from 'class-transformer';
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
	ValidateBy,
	ValidateNested,
	ValidationArguments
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

/**
 * PostgreSQL stores no NUL character in a text column or a jsonb document: an id holding one could never be stored or
 * looked up, nor a payload holding one stored.
 */
const NUL = '\u0000';

/** What the two checks of a client operation id accept, as the API description states it. */
const CLIENT_OPERATION_ID_PATTERN = '^[^\\s\\u0000]+$';

function NotContainsNul(): PropertyDecorator {
	return NotContains(NUL, { message: '$property must not contain a NUL character' });
}

function isUnreadObject(value: unknown, read: WeakSet<object>): value is object {
	if (value === null || typeof value !== 'object') {
		return false;
	}
	return !read.has(value);
}

/** A key is queued as a text to read, next to its value. */
function queueEntries(object: object, pending: unknown[]): void {
	for (const [key, entry] of Object.entries(object)) {
		pending.push(key, entry);
	}
}

/**
 * Whether a NUL character is in a text or a key of the value, at any depth. The walk keeps its own list of what is
 * left to read and reads each object once, so neither a value nested deeper than the call stack nor a cycle stops it.
 */
function holdsNulAnywhere(value: unknown): boolean {
	const pending: unknown[] = [value];
	const read = new WeakSet<object>();
	while (pending.length > 0) {
		const current = pending.pop();
		if (typeof current === 'string' && current.includes(NUL)) {
			return true;
		}
		if (isUnreadObject(current, read)) {
			read.add(current);
			queueEntries(current, pending);
		}
	}
	return false;
}

/** The id is quoted as JSON, so an id holding a space or a NUL reads in the message as it was sent. */
function payloadNulMessage(args: ValidationArguments): string {
	const operation = args.object as Partial<IOfflineOperationInput>;
	const operationId = JSON.stringify(operation.clientOperationId);
	return `payload of operation ${operationId} must not contain a NUL character in any text or key`;
}

/**
 * The payload exactly as the device sent it. Built as an object, it would lose each key every object already has,
 * such as `toString`: that key would be neither checked for a NUL nor stored.
 */
function payloadAsSent({ obj }: TransformFnParams): unknown {
	const operation = obj as Partial<IOfflineOperationInput>;
	return operation.payload;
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

	@ApiPropertyOptional({
		type: () => Object,
		description: 'What was captured; each kind validates its own. No text or key in it may hold a NUL.'
	})
	@IsOptional()
	@Transform(payloadAsSent, { toClassOnly: true })
	@IsObject()
	@ValidateBy({
		name: 'payloadHasNoNul',
		validator: {
			validate: (payload: unknown) => !holdsNulAnywhere(payload),
			defaultMessage: payloadNulMessage
		}
	})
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
