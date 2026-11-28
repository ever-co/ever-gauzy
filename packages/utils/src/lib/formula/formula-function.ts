import { FormulaType } from './formula-type';

/**
 * Why the arguments of a call do not fit its function.
 */
export interface IFormulaArgumentMismatch {
	/** The index of the argument at fault. */
	argument: number;

	/** A plain sentence saying what the function needs there. */
	message: string;
}

/**
 * What the type checker knows of a function: how many arguments it takes and the type of its result.
 */
export interface IFormulaFunctionSignature {
	/** The name a formula calls it by, in lower case. */
	name: string;

	minArguments: number;
	maxArguments: number;

	/**
	 * @param argumentTypes The types of the arguments of one call, their count already checked.
	 * @returns The type of the result, or why the arguments do not fit.
	 */
	resultType(argumentTypes: readonly FormulaType[]): FormulaType | IFormulaArgumentMismatch;
}

/** Functions by name. */
export type FormulaFunctionSignatures = ReadonlyMap<string, IFormulaFunctionSignature>;

/**
 * @param result What a signature returned.
 * @returns True when it is a mismatch rather than a type.
 */
export function isFormulaArgumentMismatch(
	result: FormulaType | IFormulaArgumentMismatch
): result is IFormulaArgumentMismatch {
	return Object.prototype.hasOwnProperty.call(result, 'argument');
}
