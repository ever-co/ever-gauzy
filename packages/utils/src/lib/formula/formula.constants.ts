/** The longest formula accepted, in characters. */
export const FORMULA_MAX_LENGTH = 2000;

/**
 * How deeply parentheses, function calls and the prefix operators `-` and `not` may nest.
 *
 * Operators between two values do not count: `a + b * c - d` nests nothing, and the length limit bounds how many a
 * formula holds.
 */
export const FORMULA_MAX_DEPTH = 32;

/** The most digits a number may carry before its decimal point. */
export const FORMULA_MAX_INTEGER_DIGITS = 30;

/** The most digits a number may carry after its decimal point; a result with more is rounded half away from zero. */
export const FORMULA_MAX_SCALE = 18;

/** The digits a number written in a formula or held by a field may carry, on each side of its point. */
export const FORMULA_DIGIT_LIMITS = Object.freeze({
	integerDigits: FORMULA_MAX_INTEGER_DIGITS,
	fractionDigits: FORMULA_MAX_SCALE
});

/** The steps one evaluation may take unless its caller gives it a budget: every node, and every row a list holds. */
export const FORMULA_DEFAULT_STEP_BUDGET = 10_000;

/** The words a field or code cannot be named, in any letter case. */
export const FORMULA_KEYWORDS: readonly string[] = ['and', 'or', 'not', 'true', 'false', 'null'];

/**
 * @param word A name.
 * @returns True when the name is a keyword of the formula language, whatever its letter case.
 */
export function isFormulaKeyword(word: string): boolean {
	return FORMULA_KEYWORDS.includes(word.toLowerCase());
}
