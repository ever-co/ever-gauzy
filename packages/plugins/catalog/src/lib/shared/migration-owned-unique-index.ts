import { IndexOptions } from 'typeorm';

/**
 * The options of a unique rule among the rows `where` names, whose index the migration owns: MySQL holds the rule
 * through key columns the entity does not map, so schema synchronization must leave the index as it is.
 *
 * TypeORM reads `synchronize` on every form of its index decorator, while its types declare it only on the form
 * without columns.
 */
export function migrationOwnedUniqueIndex(where: string): IndexOptions {
	const options: IndexOptions & { synchronize: false } = { unique: true, where, synchronize: false };
	return options;
}
