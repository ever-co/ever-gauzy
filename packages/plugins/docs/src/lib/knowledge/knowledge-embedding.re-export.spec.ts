import * as platform from '@gauzy/core';
import * as errors from './errors';

/**
 * The provider-independent parts of the knowledge pipeline moved into the core knowledge-embedding seam. Each old
 * path of this plugin must hand out the very same class or function as `@gauzy/core`: a copy would split the
 * process-wide registry in two and make an `instanceof` check on a pipeline error fail across the two.
 */
describe('knowledge-embedding re-exports', () => {
	it('hands out the core pipeline error classes and classifier from the old errors path', () => {
		expect(errors.DocsTransientError).toBe(platform.DocsTransientError);
		expect(errors.DocsPermanentError).toBe(platform.DocsPermanentError);
		expect(errors.isTransientError).toBe(platform.isTransientError);
	});

	it('keeps the error class names the pipeline and its logs rely on', () => {
		expect(new errors.DocsTransientError('socket hang up').name).toBe('DocsTransientError');
		expect(new errors.DocsPermanentError('corrupt file').name).toBe('DocsPermanentError');
	});
});
