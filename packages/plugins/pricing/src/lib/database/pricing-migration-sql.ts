import { MigrationDialect, quoteIdentifierFor } from '@gauzy/core';

/** The lock the pricing data steps take on PostgreSQL, where the API and the worker migrate at once. */
export const PRICING_MIGRATIONS_LOCK = 'gauzy-pricing:migrations';

/**
 * @param dialect The dialect the statement runs on.
 * @returns A function that quotes a table or column name for that dialect.
 */
export function quoterFor(dialect: MigrationDialect): (name: string) => string {
	return (name: string) => quoteIdentifierFor(dialect, name);
}

/**
 * @param dialect The dialect the statement runs on.
 * @param position The parameter's position, from 1.
 * @returns The positional parameter as the dialect writes it.
 */
export function parameterAt(dialect: MigrationDialect, position: number): string {
	if (dialect === 'postgres') {
		return `$${position}`;
	}
	return '?';
}
