import { getDocsConfig } from '../../docs.config';
import type { IEmbeddingServiceOptions } from '../knowledge-embedding';

/** The plugin's `GAUZY_DOCS_EMBED_BATCH_SIZE`, read on every batch as before the batch size became an option. */
export const DOCS_EMBEDDING_SERVICE_OPTIONS: IEmbeddingServiceOptions = {
	embedBatchSize: () => getDocsConfig().embedBatchSize
};
