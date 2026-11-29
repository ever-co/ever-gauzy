import { BadRequestException } from '@nestjs/common';
import { ValueTransformer } from 'typeorm';
import { DecimalString } from '@gauzy/contracts';
import { isNotNullOrUndefined } from '@gauzy/utils';
import { isValidDecimalString, normalizeDecimalString } from '../../money/decimal';

/**
 * Keeps an exact decimal column a decimal string on the way in and on the way out.
 *
 * `ColumnNumericTransformerPipe` reads a column as a JavaScript number, which holds about fifteen significant
 * digits: a `numeric(24,12)` value such as `123456789012.123456789012` came back changed, and as a number. PostgreSQL
 * and MySQL hand a numeric column over as text, which this keeps digit for digit. SQLite stores its numeric columns as
 * floating point and hands a number over, which is written in plain decimal notation, never in exponent form.
 *
 * Every value comes out in its canonical form (`12`, not `12.000000000000`), so one value reads the same on every
 * database.
 */
export class ColumnDecimalStringTransformerPipe implements ValueTransformer {
	/**
	 * @param scale The fractional digits of the column, used to write a floating point value in plain notation.
	 */
	constructor(private readonly scale: number) {}

	/**
	 * @param value The decimal to store, `null` to clear the column, or `undefined` to leave it out of the statement
	 * so the column's own default applies.
	 * @returns The canonical decimal string, `null` or `undefined`.
	 * @throws BadRequestException when the value is not an exact decimal the column can hold.
	 */
	to(value?: unknown): DecimalString | null | undefined {
		if (value === undefined) {
			return undefined;
		}
		if (value === null) {
			return null;
		}
		const decimal = this.toDecimalString(value);
		if (decimal === null) {
			throw new BadRequestException('Invalid decimal value: expected an exact decimal.');
		}
		return decimal;
	}

	/**
	 * @param value The value the database driver hands over: text on PostgreSQL and MySQL, a number on SQLite.
	 * @returns The canonical decimal string, or `null`.
	 */
	from(value?: unknown): DecimalString | null {
		if (!isNotNullOrUndefined(value)) {
			return null;
		}
		return this.toDecimalString(value);
	}

	private toDecimalString(value: unknown): DecimalString | null {
		const text = this.decimalText(value);
		if (!isValidDecimalString(text)) {
			return null;
		}
		return normalizeDecimalString(text);
	}

	private decimalText(value: unknown): string | null {
		if (typeof value === 'string') {
			return value.trim();
		}
		if (typeof value !== 'number') {
			return null;
		}
		if (!Number.isFinite(value)) {
			return null;
		}
		const text = String(value);
		if (text.includes('e')) {
			return value.toFixed(this.scale);
		}
		return text;
	}
}
