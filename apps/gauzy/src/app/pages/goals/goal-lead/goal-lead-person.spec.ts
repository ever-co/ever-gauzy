import { IEmployee, IOrganization, IOrganizationTeam, ITimeLog } from '@gauzy/contracts';
import { goalLeadPerson } from './goal-lead-person';

const lead = { id: 'lead', user: { name: 'Lead Name', email: 'lead@example.com' }, isOnline: true } as IEmployee;
const organization = { defaultStartTime: '09:00', defaultEndTime: '17:00' } as IOrganization;
const access = { canViewDetails: true, canViewProfile: true, canMessage: true };
const log = (values: object) => ({ employeeId: 'lead', duration: 3600, timeSlots: [], ...values } as ITimeLog);
const team = (id: string, isManager = false) =>
	({ id, name: `Team ${id}`, members: [{ employeeId: 'lead', isManager }] } as unknown as IOrganizationTeam);

describe('goalLeadPerson', () => {
	it('leaves the day off until the logs are read', () => {
		const person = goalLeadPerson(lead, { logs: null, teams: [] }, access, organization);
		expect(person).toMatchObject({ name: 'Lead Name', presence: 'online', teamName: null, day: null });
	});

	it("sums the lead's own logs against the organization's working day", () => {
		const logs = [
			log({ taskId: 'a', startedAt: '2026-12-01T08:00:00Z', timeSlots: [{ id: 's1', overall: 300, duration: 600 }] }),
			log({ taskId: 'b', startedAt: '2026-12-01T10:00:00Z', task: { title: 'Later' }, project: { name: 'P' } }),
			log({ employeeId: 'other', taskId: 'c', startedAt: '2026-12-01T12:00:00Z' })
		];
		const { day } = goalLeadPerson(lead, { logs, teams: [] }, access, organization);
		expect(day).toEqual({
			duration: 7200,
			activity: 50,
			tasksCount: 2,
			workPeriod: 28800,
			workdayShare: 25,
			task: { title: 'Later', projectName: 'P' }
		});
	});

	it('shows the running task and presence over a later start', () => {
		const logs = [
			log({ taskId: 'a', startedAt: '2026-12-01T08:00:00Z', isRunning: true, task: { title: 'Running' } }),
			log({ taskId: 'b', startedAt: '2026-12-01T10:00:00Z', task: { title: 'Stopped' } })
		];
		const person = goalLeadPerson(lead, { logs, teams: [] }, access, organization);
		expect(person.presence).toBe('tracking');
		expect(person.day.task.title).toBe('Running');
	});

	it("names the team with most of the lead's day, with their role in it, and skips teams they are not on", () => {
		const others = { id: 'x', name: 'Team x', members: [{ employeeId: 'other' }] } as unknown as IOrganizationTeam;
		const teams = [others, team('1'), team('2', true)];
		expect(goalLeadPerson(lead, { logs: [], teams }, access, organization)).toMatchObject({
			teamName: 'Team 1',
			isManager: false
		});
		const logs = [log({ organizationTeamId: '2' })];
		expect(goalLeadPerson(lead, { logs, teams }, access, organization)).toMatchObject({
			teamName: 'Team 2',
			isManager: true
		});
	});
});
