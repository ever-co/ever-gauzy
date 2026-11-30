import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ADMIN_CONSOLE_FEATURE_ROW } from '../admin-console.features';
import { messageOf } from './repeating-pass';

/**
 * Whether any tenant uses the console: whether a live tenant holds a live, enabled toggle of `FEATURE_ADMIN_CONSOLE`,
 * at tenant or organization scope.
 *
 * It is the toggle the feature guard reads: a toggle row decides for its scope, and a scope with no row reads the
 * configured default, which is off for this code. So with no enabled toggle, no tenant reaches the console, and the
 * worker's half reads and writes nothing of its own.
 *
 * The answer is read by one query, at boot and once a minute, through the TypeORM connection both ORM modes keep.
 * A read that fails answers off, logged once until a read succeeds.
 */
@Injectable()
export class AdminConsoleUsage {
	private readonly logger = new Logger(AdminConsoleUsage.name);
	private on = false;
	private failing = false;

	constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

	/** Whether a tenant used the console at the last read. */
	isOn(): boolean {
		return this.on;
	}

	/** Reads whether a tenant uses the console. Never rejects: a failed read answers off. */
	async refresh(): Promise<boolean> {
		try {
			this.on = await this.anyEnabledToggle();
			this.failing = false;
		} catch (error) {
			this.on = false;
			this.noteFailure(error);
		}
		return this.on;
	}

	private noteFailure(error: unknown): void {
		if (this.failing) {
			return;
		}
		this.failing = true;
		this.logger.warn(`Could not read whether a tenant uses the console, so it counts as off: ${messageOf(error)}`);
	}

	private async anyEnabledToggle(): Promise<boolean> {
		const rows: unknown[] = await this.dataSource.query(this.enabledToggleQuery(), [
			ADMIN_CONSOLE_FEATURE_ROW.code
		]);
		return rows.length > 0;
	}

	/** One live enabled toggle of the code, of a live tenant, at most. `TRUE` is a boolean on every dialect. */
	private enabledToggleQuery(): string {
		const q = (name: string) => this.dataSource.driver.escape(name);
		const code = this.dataSource.driver.createParameter('code', 0);
		const toggle = q('toggle');
		return [
			`SELECT ${toggle}.${q('id')} FROM ${q('feature_organization')} ${toggle}`,
			`INNER JOIN ${q('feature')} ${q('feature')} ON ${q('feature')}.${q('id')} = ${toggle}.${q('featureId')}`,
			`INNER JOIN ${q('tenant')} ${q('tenant')} ON ${q('tenant')}.${q('id')} = ${toggle}.${q('tenantId')}`,
			`WHERE ${q('feature')}.${q('code')} = ${code}`,
			`AND ${toggle}.${q('isEnabled')} = TRUE`,
			`AND ${toggle}.${q('deletedAt')} IS NULL`,
			`AND ${q('tenant')}.${q('deletedAt')} IS NULL`,
			'LIMIT 1'
		].join(' ');
	}
}
