/**
 * The core knowledge-embedding seam, as this plugin reaches it.
 *
 * Imported from the seam's own folder rather than the `@gauzy/core` barrel: the barrel boots the whole platform
 * graph on import, so this plugin's specs replace it at the module boundary, and the pipeline's error classes and
 * vector-store registry have to stay real behind that replacement. Both paths load the same module file, so the
 * classes and the registry are the ones every other `@gauzy/core` consumer gets.
 */
export * from '@gauzy/core/src/lib/knowledge-embedding';
