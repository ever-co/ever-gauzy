import { SCHEDULER_NODE_ID_MAX_LENGTH, schedulerNodeId } from './scheduler-node-id';

/**
 * The name the runner records on every attempt, which a process reporting on itself elsewhere must state the same.
 */
describe('schedulerNodeId', () => {
	const saved = { HOSTNAME: process.env['HOSTNAME'], COMPUTERNAME: process.env['COMPUTERNAME'] };

	const restore = (key: keyof typeof saved) => {
		if (saved[key] === undefined) {
			delete process.env[key];
			return;
		}
		process.env[key] = saved[key];
	};

	afterEach(() => {
		restore('HOSTNAME');
		restore('COMPUTERNAME');
	});

	it('names the host and the process', () => {
		process.env['HOSTNAME'] = 'worker-7c9f';

		expect(schedulerNodeId()).toBe(`worker-7c9f:${process.pid}`);
	});

	it('falls back to the Windows host name, then to an unknown host', () => {
		delete process.env['HOSTNAME'];
		process.env['COMPUTERNAME'] = 'ACME-BUILD';

		expect(schedulerNodeId()).toBe(`ACME-BUILD:${process.pid}`);

		delete process.env['COMPUTERNAME'];

		expect(schedulerNodeId()).toBe(`unknown-host:${process.pid}`);
	});

	it('cuts a host name too long for the columns short, and keeps the process id whole', () => {
		process.env['HOSTNAME'] = 'h'.repeat(300);

		const nodeId = schedulerNodeId();

		expect(nodeId).toHaveLength(SCHEDULER_NODE_ID_MAX_LENGTH);
		expect(nodeId.endsWith(`h:${process.pid}`)).toBe(true);
	});
});
