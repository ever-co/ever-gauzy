import { BusinessDocument } from './business-document.entity';
import { BusinessDocumentLine } from './business-document-line.entity';
import { BusinessDocumentLineRollup } from './business-document-line-rollup.entity';
import { BusinessDocumentLink } from './business-document-link.entity';
import { BusinessDocumentNumber } from './business-document-number.entity';
import { BusinessDocumentSeries } from './business-document-series.entity';

export { BusinessDocument } from './business-document.entity';
export { BusinessDocumentLine } from './business-document-line.entity';
export { BusinessDocumentLineRollup } from './business-document-line-rollup.entity';
export { BusinessDocumentLink } from './business-document-link.entity';
export { BusinessDocumentNumber } from './business-document-number.entity';
export { BusinessDocumentSeries } from './business-document-series.entity';
export { NIL_ID } from './nil-id';

/** Every entity of the engine, for both ORMs; each one's table is created by the plugin's migrations. */
export const BUSINESS_DOCUMENTS_ENTITIES = [
	BusinessDocument,
	BusinessDocumentLine,
	BusinessDocumentLineRollup,
	BusinessDocumentLink,
	BusinessDocumentSeries,
	BusinessDocumentNumber
];
