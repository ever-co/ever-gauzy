import { HttpStatus } from '@nestjs/common';
import { assertWriteAllowed, WriteGuardRefusedException } from './time-tracking.ports';

/**
 * The optional ports `TIME_LOG_WRITE_GUARD`, `TASK_WRITE_GUARD` and `TIMESHEET_APPROVAL_ROUTER`: a bound fake guard
 * can refuse each write it is asked about, before anything of it is written, and a write it lets go on is written as
 * before. Unbound, nothing is asked: the existing suites of each write cover that path unchanged.
 */
describe('time-tracking write guards', () => {
	describe('assertWriteAllowed', () => {
		it('lets the write go on when the guard answers nothing', () => {
			expect(() => assertWriteAllowed(null)).not.toThrow();
			expect(() => assertWriteAllowed(undefined)).not.toThrow();
		});

		it("answers a refusal with 422, the guard's code and its message", () => {
			const refusal = {
				code: 'TIMESHEET_LOCKED',
				message: 'The timesheet of 23 November is approved and locked.'
			};

			let thrown: unknown;
			try {
				assertWriteAllowed(refusal);
			} catch (error) {
				thrown = error;
			}

			expect(thrown).toBeInstanceOf(WriteGuardRefusedException);
			const exception = thrown as WriteGuardRefusedException;
			expect(exception.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
			expect(exception.getResponse()).toEqual({
				code: 'TIMESHEET_LOCKED',
				message: 'The timesheet of 23 November is approved and locked.'
			});
			expect(exception.refusal).toBe(refusal);
		});
	});
});
