import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Regression guard for two bindings that fail silently.
 *
 * `EmbeddingService` injects its model source and its options as optional tokens, so a process that binds neither
 * still boots. The cost of that tolerance: if a provider in `docs.module.ts` is dropped, nothing fails, and every
 * document is indexed keyword-only from then on. Read from the module source for the reason the knowledge-search
 * binding spec gives: instantiating `DocsModule` drags in both ORMs and the whole knowledge pipeline.
 */
describe('embedding service bindings', () => {
	const moduleSource = readFileSync(join(__dirname, '..', '..', 'docs.module.ts'), 'utf8');

	it('binds the model source to the plugin AI seam', () => {
		expect(moduleSource).toMatch(/provide:\s*EMBEDDING_MODEL_SOURCE\s*,\s*useExisting:\s*DocsAiService/);
	});

	it('binds the batch size the plugin reads from its environment', () => {
		expect(moduleSource).toMatch(
			/provide:\s*EMBEDDING_SERVICE_OPTIONS\s*,\s*useValue:\s*DOCS_EMBEDDING_SERVICE_OPTIONS/
		);
	});
});
