import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventOutboxStatus, WebhookDeliveryStatus } from '@gauzy/contracts';
import {
	IAdminBacklogCards,
	IAdminBacklogCount,
	IAdminConsumerBacklog,
	IAdminEndpointBacklog,
	IAdminOutboxBacklog,
	IAdminWebhookBacklog
} from './admin-workers.types';

/** The most consumers and endpoints a card lists: the most lagging consumers, the endpoints failing most. */
export const BACKLOG_ROWS_SHOWN = 50;

/** The statuses of a row still to be handed on, as the dispatch and the retry passes read them. */
const WAITING_STATUSES = [EventOutboxStatus.PENDING, EventOutboxStatus.FAILED];
const FAILING_STATUSES = new Set<string>([EventOutboxStatus.FAILED, WebhookDeliveryStatus.FAILED]);

/** A text instant with no zone: how SQLite hands back what TypeORM stored, in UTC. */
const ZONELESS_INSTANT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/;

/** One group's count, as the database answers it: a count may come back as text, an instant as text. */
interface IBacklogRow {
	status: string;
	total: number | string;
	oldestAt: Date | string | null;
	consumerKey?: string;
	subscriptionId?: string;
	tenantId?: string | null;
}

function instantOf(value: Date | string | null): Date | null {
	if (value === null) {
		return null;
	}
	if (value instanceof Date) {
		return value;
	}
	if (ZONELESS_INSTANT.test(value)) {
		return new Date(`${value.replace(' ', 'T')}Z`);
	}
	return new Date(value);
}

function earliest(left: Date | null, right: Date | null): Date | null {
	if (!left) {
		return right;
	}
	if (!right) {
		return left;
	}
	if (right.getTime() < left.getTime()) {
		return right;
	}
	return left;
}

function countOf(rows: IBacklogRow[]): IAdminBacklogCount {
	const count: IAdminBacklogCount = { pending: 0, failing: 0, oldestAt: null };
	for (const row of rows) {
		const total = Number(row.total);
		if (FAILING_STATUSES.has(row.status)) {
			count.failing += total;
		} else {
			count.pending += total;
		}
		count.oldestAt = earliest(count.oldestAt, instantOf(row.oldestAt));
	}
	return count;
}

function groupsOf(rows: IBacklogRow[], keyOf: (row: IBacklogRow) => string): IBacklogRow[][] {
	const groups = new Map<string, IBacklogRow[]>();
	for (const row of rows) {
		const key = keyOf(row);
		const group = groups.get(key) ?? [];
		group.push(row);
		groups.set(key, group);
	}
	return [...groups.values()];
}

function byOldestFirst(left: IAdminBacklogCount, right: IAdminBacklogCount): number {
	return left.oldestAt.getTime() - right.oldestAt.getTime();
}

function byMostFailingFirst(left: IAdminBacklogCount, right: IAdminBacklogCount): number {
	return right.failing - left.failing;
}

function consumersOf(rows: IBacklogRow[]): IAdminConsumerBacklog[] {
	const consumers = groupsOf(rows, (row) => row.consumerKey).map((group) => ({
		consumerKey: group[0].consumerKey,
		...countOf(group)
	}));
	return consumers.sort(byOldestFirst).slice(0, BACKLOG_ROWS_SHOWN);
}

function failingEndpointsOf(rows: IBacklogRow[]): IAdminEndpointBacklog[] {
	const endpoints = groupsOf(rows, (row) => row.subscriptionId).map((group) => ({
		subscriptionId: group[0].subscriptionId,
		tenantId: group[0].tenantId ?? null,
		...countOf(group)
	}));
	const failing = endpoints.filter((endpoint) => endpoint.failing > 0);
	return failing.sort(byMostFailingFirst).slice(0, BACKLOG_ROWS_SHOWN);
}

/**
 * The outbox and webhook backlog cards: how many events wait to be dispatched, how far behind each consumer is,
 * and which webhook endpoints fail, across every tenant.
 *
 * Counts only, read from the existing tables with no payload, body or address. A row counts while the dispatch or
 * the retry pass still has it to hand on (`PENDING`, or `FAILED` with another attempt scheduled), as those passes
 * read it: soft-deleted rows aside. Terminal rows are the dead letters' concern.
 *
 * Read through the TypeORM connection both ORM modes keep, one grouped query per table.
 */
@Injectable()
export class BacklogCardsService {
	constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

	async read(): Promise<IAdminBacklogCards> {
		const outbox = await this.readOutbox();
		const webhooks = await this.readWebhooks();
		return { outbox, webhooks };
	}

	private async readOutbox(): Promise<IAdminOutboxBacklog> {
		const events = await this.waitingRows('event_outbox', []);
		const deliveries = await this.waitingRows('event_delivery', ['consumerKey']);
		return { ...countOf(events), consumers: consumersOf(deliveries) };
	}

	private async readWebhooks(): Promise<IAdminWebhookBacklog> {
		const deliveries = await this.waitingRows('webhook_delivery', ['subscriptionId', 'tenantId']);
		return { ...countOf(deliveries), endpoints: failingEndpointsOf(deliveries) };
	}

	private waitingRows(table: string, keyColumns: string[]): Promise<IBacklogRow[]> {
		return this.dataSource.query(this.waitingRowsQuery(table, keyColumns), WAITING_STATUSES);
	}

	/** The rows still to hand on, counted per key and status, with the oldest instant of each group. */
	private waitingRowsQuery(table: string, keyColumns: string[]): string {
		const q = (name: string) => this.dataSource.driver.escape(name);
		const pending = this.dataSource.driver.createParameter('pending', 0);
		const failing = this.dataSource.driver.createParameter('failing', 1);
		const grouped = [...keyColumns, 'status'].map(q).join(', ');
		return [
			`SELECT ${grouped}, COUNT(*) AS ${q('total')}, MIN(${q('createdAt')}) AS ${q('oldestAt')}`,
			`FROM ${q(table)}`,
			`WHERE ${q('status')} IN (${pending}, ${failing})`,
			`AND ${q('deletedAt')} IS NULL`,
			`GROUP BY ${grouped}`
		].join(' ');
	}
}
