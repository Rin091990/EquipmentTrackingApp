jest.mock('pg');

const request = require('supertest');
const { __mockQuery } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');
const { buildDashboard, classifyIssue } = require('../networkDashboard');

const switchRow = (overrides) => ({
  id: 1,
  building: 'הנדסה',
  name: 'SW-1',
  location: null,
  port_count: 10,
  used_ports: 2,
  linked_points: 1,
  unassigned_points: 1,
  ...overrides,
});

const issueRow = (overrides) => ({
  id: 7,
  point_label: 'A-10',
  port_number: 3,
  office: '250',
  employee_name: null,
  switch_id: 1,
  switch_name: 'SW-1',
  building: 'הנדסה',
  equipment_id: null,
  accessory_id: null,
  ...overrides,
});

describe('classifyIssue', () => {
  it.each([
    [{ equipment_id: 4, equipment_status: 'scrapped' }, 'equipment_scrapped', 'גרוט'],
    [
      { equipment_id: 4, equipment_status: 'active', equipment_building: 'מנהלה', equipment_office: '12' },
      'equipment_moved',
      'מבנה מנהלה, משרד 12',
    ],
    [{ accessory_id: 3, accessory_building: 'הנדסה', accessory_office: '210' }, 'accessory_moved', 'משרד 210'],
    [{ employee_name: 'דנה' }, 'employee_missing', 'לעובד דנה אין ציוד רשום במשרד 250'],
  ])('%o -> %s', (overrides, kind, text) => {
    const issue = classifyIssue(issueRow(overrides));
    expect(issue.kind).toBe(kind);
    expect(issue.message).toContain(text);
  });
});

describe('buildDashboard', () => {
  const dashboard = buildDashboard(
    [
      switchRow({ id: 1, name: 'SW-1', used_ports: 9, linked_points: 5, unassigned_points: 2 }),
      switchRow({ id: 2, name: 'SW-2', used_ports: 8, linked_points: 0, unassigned_points: 0 }),
      switchRow({ id: 3, building: 'מנהלה', name: 'M-1', port_count: 24, used_ports: 0, linked_points: 0, unassigned_points: 0 }),
    ],
    [issueRow({ employee_name: 'דנה' })]
  );

  it('totals ports, links and issues', () => {
    expect(dashboard.totals).toEqual({
      switchCount: 3,
      portCount: 44,
      usedPorts: 17,
      linkedPoints: 5,
      unassignedPoints: 2,
      usage: 17 / 44,
      nearFullSwitches: 2,
      issueCount: 1,
    });
  });

  it('aggregates per building', () => {
    expect(dashboard.buildings).toEqual([
      expect.objectContaining({
        building: 'הנדסה',
        switchCount: 2,
        portCount: 20,
        usedPorts: 17,
        usage: 0.85,
        nearFullSwitches: 2,
        issueCount: 1,
      }),
      expect.objectContaining({ building: 'מנהלה', usedPorts: 0, usage: 0, issueCount: 0 }),
    ]);
  });

  it('lists switches at 80% or more, fullest first', () => {
    expect(dashboard.nearFullSwitches.map((item) => [item.name, item.usage])).toEqual([
      ['SW-1', 0.9],
      ['SW-2', 0.8],
    ]);
  });

  it('handles an empty network', () => {
    const empty = buildDashboard([], []);
    expect(empty.totals.usage).toBe(0);
    expect(empty.buildings).toEqual([]);
  });
});

describe('GET /api/network-dashboard', () => {
  beforeEach(() => {
    __mockQuery.mockReset();
    __mockQuery.mockImplementation(async (sql) =>
      /FROM network_switches s\s+LEFT JOIN wall_points/.test(sql)
        ? { rows: [switchRow()] }
        : { rows: [issueRow({ equipment_id: 4, equipment_status: 'scrapped' })] }
    );
  });

  it('requires authentication', async () => {
    const res = await request(app).get('/api/network-dashboard');
    expect(res.status).toBe(401);
  });

  it('returns the dashboard to viewers', async () => {
    const token = await loginAs(app, 'viewer');
    const res = await request(app)
      .get('/api/network-dashboard')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ switchCount: 1, usedPorts: 2, issueCount: 1 });
    expect(res.body.issues[0]).toMatchObject({ pointLabel: 'A-10', kind: 'equipment_scrapped' });
  });

  it('reports database errors', async () => {
    __mockQuery.mockRejectedValue(new Error('db down'));
    const token = await loginAs(app, 'viewer');
    const res = await request(app)
      .get('/api/network-dashboard')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(500);
  });
});
