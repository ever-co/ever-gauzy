import { OmitType, PartialType } from '@nestjs/swagger';
import { UpdateTaskDTO } from './update-task.dto';

/**
 * A change to a task from its record writer: any field the task update takes, none of them required, and never the
 * tenant or the organization, so a writer changes a task where it is.
 */
export class TaskRecordPatchDTO extends PartialType(
	OmitType(UpdateTaskDTO, ['tenant', 'tenantId', 'organization', 'organizationId'] as const)
) {}
