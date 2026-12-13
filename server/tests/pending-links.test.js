jest.mock('pg');

const request = require('supertest');
const { __mockQuery } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');
const { buildPendingLinks } = require('../pendingLinks');
const { stripReleaseNote } = require('../equipmentRelease');

const computer = {
  id: 4,
  name: 'ניר',
  email: 'nir@example.com',
  building: 'הנדסה',
  office: '210',
  category: 'computer',
  manufacturer: 'Lenovo',
  model: 'E14',
  serial_number: 'SN-4',
};

const freePoint = (overrides) => ({
  id: 10,
  point_label: 'B-1',
  port_number: 5,
  office: '210',
  notes: null,
  switch_id: 1,
  switch_name: 'SW-1',
  building: 'הנדסה',
  ...overrides,
});

describe('stripReleaseNote', () => {
  it.each([
    ['היה מחובר: מחשב', null],
    ['ליד החלון · היה מחובר: מחשב', 'ליד החלון'],
    ['היה מחובר: מחשב / טלפון · ליד החלון', 'ליד החלון'],
    ['ליד החלון', 'ליד החלון'],
    [null, null],
  ])('%p -> %p', (notes, expected) => {
    expect(stripReleaseNote(notes)).toBe(expected);
  });
});

describe('buildPendingLinks', () => {
  const result = buildPendingLinks(
    [computer],
    [
      freePoint({ id: 11, point_label: 'B-2', port_number: 2 }),
      freePoint({ id: 16, point_label: 'B-5', port_number: 8, notes: 'מחשב' }),
      freePoint({ id: 12, point_label: 'B-3', port_number: 9, notes: 'היה מחובר: טלפון' }),
      freePoint({ id: 13, point_label: 'B-4', port_number: 7, notes: 'היה מחובר: מחשב' }),
      freePoint({ id: 14, point_label: 'A-10', office: '250', notes: 'היה מחובר: מחשב' }),
      freePoint({ id: 15, point_label: 'M-1', building: 'מנהלה', notes: null }),
    ]
  );

  it('suggests free points in the equipment office, a point of the same device first', () => {
    const [item] = result.items;
    expect(item).toMatchObject({ equipmentId: 4, name: 'ניר', building: 'הנדסה', office: '210' });
    expect(item.candidates.map((point) => [point.pointLabel, point.suggested])).toEqual([
      ['B-4', true],
      ['B-5', true],
      ['B-3', false],
      ['B-2', false],
    ]);
  });

  it('lists freed points of every office', () => {
    expect(result.releasedPoints.map((point) => point.pointLabel)).toEqual(['B-3', 'B-4', 'A-10']);
    expect(result.releasedPoints.every((point) => point.released)).toBe(true);
  });

  it('leaves candidates empty when the office has no free point', () => {
    const empty = buildPendingLinks([{ ...computer, office: '999' }], [freePoint()]);
    expect(empty.items[0].candidates).toEqual([]);
    expect(empty.releasedPoints).toEqual([]);
  });
});

const SQL = {
  pending: /FROM forms f\s+WHERE f\.status = 'active'/,
  freePoints: /WHERE w\.equipment_id IS NULL AND w\.accessory_id IS NULL AND w\.employee_name IS NULL/,
  pointById: /FROM wall_points w[\s\S]*WHERE w\.id = \$1/,
  switchById: /SELECT \* FROM network_switches WHERE id = \$1/,
  equipmentById: /FROM forms WHERE id = \$1/,
  linkPoint: /UPDATE wall_points\s+SET equipment_id = \$1/,
  networkHistory: /INSERT INTO network_history/,
};

const routeSql = (routes) => {
  __mockQuery.mockImplementation(async (sql, params) => {
    const match = routes.find(([pattern]) => pattern.test(sql));
    if (!match) return { rows: [], rowCount: 0 };
    const answer = match[1];
    return typeof answer === 'function' ? answer(params, sql) : answer;
  });
};

const callsOf = (pattern) => __mockQuery.mock.calls.filter(([sql]) => pattern.test(sql));

let adminToken;
let viewerToken;

beforeAll(async () => {
  adminToken = await loginAs(app, 'admin');
  viewerToken = await loginAs(app, 'viewer');
});

beforeEach(() => {
  __mockQuery.mockReset();
  routeSql([]);
});

describe('GET /api/network-pending', () => {
  it('returns pending equipment with candidates and freed points', async () => {
    routeSql([
      [SQL.pending, { rows: [computer] }],
      [SQL.freePoints, { rows: [freePoint({ notes: 'היה מחובר: מחשב' })] }],
    ]);

    const res = await request(app)
      .get('/api/network-pending')
      .set('Authorization', `Bearer ${viewerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.items[0].candidates[0]).toMatchObject({ id: 10, suggested: true });
    expect(res.body.releasedPoints).toHaveLength(1);
    expect(callsOf(SQL.pending)[0][1]).toEqual([['computer']]);
  });

  it('requires login', async () => {
    const res = await request(app).get('/api/network-pending');
    expect(res.status).toBe(401);
  });
});

describe('POST /api/wall-points/:id/link', () => {
  const point = {
    id: 10,
    switch_id: 1,
    point_label: 'B-1',
    office: '210',
    port_number: 5,
    notes: 'ליד הדלת · היה מחובר: מחשב',
    equipment_id: null,
    accessory_id: null,
    employee_name: null,
    employee_email: null,
  };
  const networkSwitch = { id: 1, building: 'הנדסה', name: 'SW-1', port_count: 24 };
  const equipment = { id: 4, status: 'active', name: 'ניר', email: 'nir@example.com', building: 'הנדסה', office: '210' };

  // The point read returns the linked point once the UPDATE ran.
  const routes = ({ pointRow = point, equipmentRow = equipment, linkRows = [{ id: 10 }] } = {}) => {
    let linked = null;
    return [
      [
        SQL.linkPoint,
        (params) => {
          if (linkRows.length > 0) {
            linked = { ...pointRow, equipment_id: params[0], employee_name: params[1], employee_email: params[2], notes: params[3] };
          }
          return { rows: linkRows };
        },
      ],
      [SQL.pointById, () => ({ rows: [linked || pointRow].filter(Boolean) })],
      [SQL.switchById, { rows: [networkSwitch] }],
      [SQL.equipmentById, { rows: [equipmentRow].filter(Boolean) }],
    ];
  };

  const link = (body, token = adminToken) =>
    request(app).post('/api/wall-points/10/link').set('Authorization', `Bearer ${token}`).send(body);

  it('links the point, removes the release note and records history', async () => {
    routeSql(routes());

    const res = await link({ equipmentId: 4 });

    expect(res.status).toBe(200);
    expect(callsOf(SQL.linkPoint)[0][1]).toEqual([4, 'ניר', 'nir@example.com', 'ליד הדלת', 10]);
    expect(res.body.row).toMatchObject({ equipment_id: 4, notes: 'ליד הדלת' });
    expect(callsOf(SQL.networkHistory)).toHaveLength(1);
    expect(callsOf(/^COMMIT/)).toHaveLength(1);
  });

  it('keeps the note when asked to', async () => {
    routeSql(routes());

    await link({ equipmentId: 4, clearReleaseNote: false });

    expect(callsOf(SQL.linkPoint)[0][1][3]).toBe(point.notes);
  });

  it.each([
    ['a point that is already linked', { pointRow: { ...point, equipment_id: 9 } }, 409],
    ['a point assigned to an employee', { pointRow: { ...point, employee_name: 'דנה' } }, 409],
    ['scrapped equipment', { equipmentRow: { ...equipment, status: 'scrapped' } }, 400],
    ['equipment in another office', { equipmentRow: { ...equipment, office: '250' } }, 400],
    ['unknown equipment', { equipmentRow: null }, 404],
    ['a point linked meanwhile', { linkRows: [] }, 409],
  ])('refuses %s', async (_label, options, status) => {
    routeSql(routes(options));

    const res = await link({ equipmentId: 4 });

    expect(res.status).toBe(status);
    expect(callsOf(SQL.networkHistory)).toHaveLength(0);
  });

  it('refuses a missing equipment id and an unknown point', async () => {
    routeSql(routes({ pointRow: null }));
    expect((await link({})).status).toBe(400);
    expect((await link({ equipmentId: 4 })).status).toBe(404);
  });

  it('is admin only', async () => {
    routeSql(routes());
    const res = await link({ equipmentId: 4 }, viewerToken);
    expect(res.status).toBe(403);
    expect(callsOf(SQL.linkPoint)).toHaveLength(0);
  });
});
