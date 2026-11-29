import { IRequestApprovalRouter } from '@gauzy/contracts';
import type { MultiOrmEntityManager } from '../core/entities/subscribers/entity-event-subscriber.types';

/**
 * The request-approval router (`REQUEST_APPROVAL_ROUTER`) as core calls it: every call runs on the decision's open
 * transaction, handed over as the ORM entity manager that transaction runs on.
 */
export type CoreRequestApprovalRouter = IRequestApprovalRouter<MultiOrmEntityManager>;
