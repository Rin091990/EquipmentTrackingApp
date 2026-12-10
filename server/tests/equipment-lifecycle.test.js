jest.mock('pg');

const request = require('supertest');
const { __mockQuery } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');
const { appendNote, deviceWord } = require('../equipmentRelease');

const laptop = {
  id: 4,
  name: 'ניר',
  email: 'nir@example.com',
  building: 'הנדסה',
  office: '250',
  category: 'computer',
  status: 'active',
  serial_number: 'SN-4',
  inventory_serial: 'INV-4',
};
const phone = { ...laptop, id: 5, category: 'phone', serial_number: 'SN-5' };

const linkedPoint = {
  id: 10,
  switch_id: 1,
  port_number: 9,
  point_label: 'A-10',
  office: '250',
  notes: null,
  equipment_id: 4,
  accessory_id: null,
  employee_name: 'ניר',
  employee_email: 'nir@example.com',
  switch_building: 'הנדסה',
  switch_name: 'Handasa01',
};
const employeePoint = {
  ...linkedPoint,
  id: 11,
  port_number: 10,
  point_label: 'A-11',
  notes: 'ליד החלון',
  equipment_id: null,
};

const SQL = {
  formsById: /SELECT \* FROM forms WHERE id = \$1/,
  formsByIds: /SELECT \* FROM forms WHERE id = ANY/,
  directPoints: /WHERE p\.equipment_id = ANY/,
  employeePoints: /WHERE p\.equipment_id IS NULL AND p\.accessory_id IS NULL/,
  stillHere: /status = 'active' AND TRIM\(name\) = \$1/,
  clearPoint: /UPDATE wall_points\s+SET equipment_id = NULL/,
  pointById: /FROM wall_points w[\s\S]*WHERE w\.id = \$1/,
  updateForms: /UPDATE forms/,
  deleteForms: /DELETE FROM forms/,
  itemHistory: /INSERT INTO item_history/,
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

// UPDATE forms ... RETURNING * echoes the row with the new status / owner.
const echoUpdate = (base) => (params, sql) => {
  if (/status = 'available'/.test(sql)) {
    return { rows: [{ ...base, status: 'available', name: null, email: null, building: null, office: null }] };
  }
  if (/status = 'active', name = \$1/.test(sql)) {
    return {
      rows: [{ ...base, status: 'active', name: params[0], email: params[1], building: params[2], office: params[3] }],
    };
  }
  if (/SET status = 'scrapped'/.test(sql)) return { rows: [{ ...base, status: 'scrapped' }] };
  return { rows: [{ ...base, name: params[0], email: params[1], building: params[2], office: params[3], status: params[4] }] };
};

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

const post = (url, body, token = adminToken) =>
  request(app).post(`/api${url}`).set('Authorization', `Bearer ${token}`).send(body);

describe('notes on released wall points', () => {
  it.each([
    ['computer', 'מחשב'],
    ['phone', 'טלפון'],
    ['printer', 'מדפסת'],
    ['tablet', 'tablet'],
    [null, 'ציוד'],
  ])('%s -> %s', (category, word) => {
    expect(deviceWord(category)).toBe(word);
  });

  it.each([
    [null, ['מחשב'], 'היה מחובר: מחשב'],
    ['ליד החלון', ['מחשב'], 'ליד החלון · היה מחובר: מחשב'],
    ['מחשב', ['מחשב'], 'היה מחובר: מחשב'],
    ['x · היה מחובר: מחשב', ['מחשב'], 'x · היה מחובר: מחשב'],
    [null, ['מחשב', 'טלפון', 'מחשב'], 'היה מחובר: מחשב / טלפון'],
  ])('appendNote(%p, %p)', (notes, words, expected) => {
    expect(appendNote(notes, words)).toBe(expected);
  });
});

describe('POST /api/equipment/return', () => {
  const routes = (extra = []) => [
    ...extra,
    [SQL.formsByIds, { rows: [laptop, phone] }],
    [SQL.directPoints, { rows: [linkedPoint] }],
    [SQL.employeePoints, { rows: [employeePoint] }],
    [SQL.pointById, { rows: [{ ...linkedPoint, equipment_id: null, employee_name: null, notes: 'היה מחובר: מחשב' }] }],
    [SQL.updateForms, echoUpdate(laptop)],
  ];

  it('is admin only and validates ids', async () => {
    expect((await post('/equipment/return', { ids: [4] }, viewerToken)).status).toBe(403);
    expect((await post('/equipment/return', { ids: [] })).status).toBe(400);
    expect((await post('/equipment/return', { ids: ['x'] })).status).toBe(400);
  });

  it('refuses items that are not active', async () => {
    routeSql([[SQL.formsByIds, { rows: [{ ...laptop, status: 'scrapped' }] }]]);
    const res = await post('/equipment/return', { ids: [4] });
    expect(res.status).toBe(400);
    expect(callsOf(/^BEGIN$/)).toHaveLength(0);
  });

  it('returns 404 when an id does not exist', async () => {
    routeSql([[SQL.formsByIds, { rows: [laptop] }]]);
    expect((await post('/equipment/return', { ids: [4, 99] })).status).toBe(404);
  });

  it('makes the items available and releases their wall points', async () => {
    routeSql(routes());

    const res = await post('/equipment/return', { ids: [4, 5] });

    expect(res.status).toBe(200);
    expect(res.body.rows.every((row) => row.status === 'available' && row.name === null)).toBe(true);
    expect(callsOf(/^BEGIN$/)).toHaveLength(1);
    expect(callsOf(/^COMMIT$/)).toHaveLength(1);
    expect(callsOf(SQL.itemHistory)).toHaveLength(2);

    // The linked point keeps its port; device and employee are cleared with a note.
    const [directClear, employeeClear] = callsOf(SQL.clearPoint);
    expect(directClear[1]).toEqual(['היה מחובר: מחשב', 10]);
    // The employee had no other active equipment there: their point is released too,
    // noted with everything they returned in that office.
    expect(employeeClear[1]).toEqual(['ליד החלון · היה מחובר: מחשב / טלפון', 11]);
    expect(callsOf(SQL.networkHistory)).toHaveLength(2);
    expect(res.body.releasedPoints.map((point) => point.pointLabel)).toEqual(['A-10', 'A-11']);
    expect(res.body.message).toContain('2 נקודות בקיר שוחררו');
  });

  it('releases points before clearing the owner, so history shows the employee', async () => {
    routeSql(routes());
    await post('/equipment/return', { ids: [4, 5] });

    const sqls = __mockQuery.mock.calls.map(([sql]) => sql);
    const firstPointRead = sqls.findIndex((sql) => SQL.directPoints.test(sql));
    const firstFormsUpdate = sqls.findIndex((sql) => SQL.updateForms.test(sql));
    expect(firstPointRead).toBeLessThan(firstFormsUpdate);
  });

  it('keeps employee points while the employee still has equipment in the office', async () => {
    routeSql(routes([[SQL.stillHere, { rows: [{ '?column?': 1 }] }]]));

    const res = await post('/equipment/return', { ids: [4, 5] });

    expect(res.status).toBe(200);

    expect(callsOf(SQL.employeePoints)).toHaveLength(0);
    expect(callsOf(SQL.clearPoint)).toHaveLength(1);
  });

  it('rolls back when a write fails', async () => {
    __mockQuery.mockImplementation(async (sql) => {
      if (SQL.formsByIds.test(sql)) return { rows: [laptop] };
      if (SQL.updateForms.test(sql)) throw new Error('boom');
      return { rows: [] };
    });

    const res = await post('/equipment/return', { ids: [4] });

    expect(res.status).toBe(500);
    expect(callsOf(/^ROLLBACK$/)).toHaveLength(1);
    expect(callsOf(/^COMMIT$/)).toHaveLength(0);
  });
});

describe('POST /api/equipment/:id/assign', () => {
  const available = { ...laptop, status: 'available', name: null, email: null, building: null, office: null };
  const body = { name: 'דנה', email: 'dana@example.com', building: 'הנדסה', office: '210' };

  it('requires all fields', async () => {
    expect((await post('/equipment/4/assign', { ...body, office: ' ' })).status).toBe(400);
  });

  it('only assigns available items', async () => {
    routeSql([[SQL.formsById, { rows: [laptop] }]]);
    expect((await post('/equipment/4/assign', body)).status).toBe(400);
  });

  it('assigns the item and records history', async () => {
    routeSql([
      [SQL.formsById, { rows: [available] }],
      [SQL.updateForms, echoUpdate(available)],
    ]);

    const res = await post('/equipment/4/assign', body);

    expect(res.status).toBe(200);
    expect(res.body.row).toMatchObject({ status: 'active', name: 'דנה', office: '210' });
    const [history] = callsOf(SQL.itemHistory);
    expect(history[1][3]).toContain('סטטוס');
    expect(history[1][4]).toContain('סטטוס: פנוי');
  });
});

describe('POST /api/equipment/:id/scrap', () => {
  it('scraps an available item', async () => {
    const available = { ...laptop, status: 'available' };
    routeSql([
      [SQL.formsById, { rows: [available] }],
      [SQL.updateForms, echoUpdate(available)],
    ]);

    const res = await post('/equipment/4/scrap', {});

    expect(res.status).toBe(200);
    expect(res.body.row.status).toBe('scrapped');
  });

  it('releases the wall points of an active item', async () => {
    routeSql([
      [SQL.formsById, { rows: [laptop] }],
      [SQL.directPoints, { rows: [linkedPoint] }],
      [SQL.updateForms, echoUpdate(laptop)],
    ]);

    const res = await post('/equipment/4/scrap', {});

    expect(res.status).toBe(200);
    expect(callsOf(SQL.clearPoint)[0][1]).toEqual(['היה מחובר: מחשב', 10]);
    // Scrapping is not an employee leaving: their other points stay.
    expect(callsOf(SQL.employeePoints)).toHaveLength(0);
  });

  it('refuses an item that is already scrapped', async () => {
    routeSql([[SQL.formsById, { rows: [{ ...laptop, status: 'scrapped' }] }]]);
    expect((await post('/equipment/4/scrap', {})).status).toBe(400);
  });
});

describe('existing flows release wall points too', () => {
  it('PUT /api/update/:id releases points when the status becomes scrapped', async () => {
    routeSql([
      [SQL.formsById, { rows: [laptop] }],
      [SQL.directPoints, { rows: [linkedPoint] }],
      [SQL.updateForms, echoUpdate(laptop)],
    ]);

    const res = await request(app)
      .put('/api/update/4')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'ניר', email: 'nir@example.com', building: 'הנדסה', office: '250', inventorySerial: 'INV-4', status: 'scrapped' });

    expect(res.status).toBe(200);
    expect(callsOf(SQL.clearPoint)).toHaveLength(1);
  });

  const update = (body) =>
    request(app)
      .put('/api/update/4')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'ניר', email: 'nir@example.com', building: 'הנדסה', office: '250', inventorySerial: 'INV-4', ...body });

  it('PUT /api/update/:id keeps a moved item with its employee and releases the old office points', async () => {
    routeSql([
      [SQL.formsById, { rows: [laptop] }],
      [SQL.directPoints, { rows: [linkedPoint] }],
      [SQL.employeePoints, { rows: [employeePoint] }],
      [SQL.updateForms, echoUpdate(laptop)],
    ]);

    const res = await update({ office: '210' });

    expect(res.status).toBe(200);
    expect(res.body.row).toMatchObject({ status: 'active', name: 'ניר', office: '210' });
    // The old office's points keep their port and say a computer used to be there.
    expect(callsOf(SQL.clearPoint).map(([, params]) => params)).toEqual([
      ['היה מחובר: מחשב', 10],
      ['ליד החלון · היה מחובר: מחשב', 11],
    ]);
    // Only the employee's equipment other than the moved item counts as "still there".
    expect(callsOf(SQL.stillHere)[0][1]).toEqual(['ניר', 'nir@example.com', 'הנדסה', '250', [4]]);
    expect(res.body.message).toContain('2 נקודות בקיר שוחררו');
  });

  it('PUT /api/update/:id keeps the employee points of the old office while they still have equipment there', async () => {
    routeSql([
      [SQL.formsById, { rows: [laptop] }],
      [SQL.stillHere, { rows: [{ '?column?': 1 }] }],
      [SQL.updateForms, echoUpdate(laptop)],
    ]);

    await update({ building: 'מנהלה' });

    expect(callsOf(SQL.directPoints)).toHaveLength(1);
    expect(callsOf(SQL.employeePoints)).toHaveLength(0);
  });

  it('PUT /api/update/:id does not touch wall points when the location is unchanged', async () => {
    routeSql([
      [SQL.formsById, { rows: [laptop] }],
      [SQL.updateForms, echoUpdate(laptop)],
    ]);

    const res = await update({ office: ' 250 ', inventorySerial: 'INV-NEW' });

    expect(res.status).toBe(200);
    expect(callsOf(SQL.directPoints)).toHaveLength(0);
  });

  it('PUT /api/update/:id refuses to edit an available item', async () => {
    routeSql([[SQL.formsById, { rows: [{ ...laptop, status: 'available' }] }]]);
    const res = await request(app)
      .put('/api/update/4')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'x', email: 'x@x.com', building: 'a', office: 'b', inventorySerial: 'I' });
    expect(res.status).toBe(400);
  });

  it('DELETE /api/delete/:id releases points before deleting', async () => {
    routeSql([
      [SQL.formsById, { rows: [laptop] }],
      [SQL.directPoints, { rows: [linkedPoint] }],
    ]);

    const res = await request(app)
      .delete('/api/delete/4')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    const sqls = __mockQuery.mock.calls.map(([sql]) => sql);
    expect(sqls.findIndex((sql) => SQL.clearPoint.test(sql))).toBeLessThan(
      sqls.findIndex((sql) => SQL.deleteForms.test(sql))
    );
  });
});
