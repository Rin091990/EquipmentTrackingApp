jest.mock('pg');

const request = require('supertest');
const { __mockQuery, __mockRelease } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');

// ---------- SQL-routed mock ----------
// Each test declares answers per query pattern; anything else returns an empty result.
// Routing by SQL (instead of call order) keeps tests stable when BEGIN/COMMIT are added.

const SQL = {
  listSwitches: /WHERE \(\$1::varchar IS NULL OR s\.building/,
  switchById: /FROM network_switches WHERE id = \$1/,
  switchUsage: /MAX\(w\.port_number\)/,
  switchWithCount: /SELECT s\.\*, COUNT\(w\.id\)::int AS point_count\s+FROM network_switches s/,
  insertSwitch: /INSERT INTO network_switches/,
  updateSwitch: /UPDATE network_switches/,
  deleteSwitch: /DELETE FROM network_switches/,
  pointById: /FROM wall_points w[\s\S]*WHERE w\.id = \$1/,
  insertPoint: /INSERT INTO wall_points/,
  updatePoint: /UPDATE wall_points/,
  deletePoint: /DELETE FROM wall_points/,
  employeeCheck: /SELECT 1 FROM forms/,
  equipmentLookup: /FROM forms\s+WHERE id = \$1/,
  accessoryCheck: /FROM office_accessories/,
  equipmentPoints: /FROM forms f/,
  insertHistory: /INSERT INTO network_history/,
  selectHistory: /FROM network_history/,
};

const EMPTY = { rows: [], rowCount: 0 };

const routeSql = (routes) => {
  __mockQuery.mockImplementation(async (sql, params) => {
    const match = routes.find(([pattern]) => pattern.test(sql));
    if (!match) return EMPTY;
    const answer = match[1];
    if (answer instanceof Error) throw answer;
    return typeof answer === 'function' ? answer(params) : answer;
  });
};

const calls = (pattern) => __mockQuery.mock.calls.filter(([sql]) => pattern.test(sql));
const paramsOf = (pattern, index = 0) => calls(pattern)[index]?.[1];
const statementOrder = () =>
  __mockQuery.mock.calls.map(([sql]) => sql.trim().split(/\s+/)[0].toUpperCase());

const historyEntry = (index = 0) => {
  const params = paramsOf(SQL.insertHistory, index);
  if (!params) return null;
  const [entityType, action, building, switchId, wallPointId, switchName, pointLabel, changes, changedBy] =
    params;
  return {
    entityType,
    action,
    building,
    switchId,
    wallPointId,
    switchName,
    pointLabel,
    changes: JSON.parse(changes),
    changedBy,
  };
};

const uniqueViolation = (constraint) =>
  Object.assign(new Error('duplicate key'), { code: '23505', constraint });

const sampleSwitch = {
  id: 7,
  building: 'הנדסה',
  name: 'SW-1',
  manufacturer: 'Cisco',
  mac_address: null,
  ip_address: '10.0.0.4',
  poe_ports: null,
  port_count: 24,
  location: 'ארון קומה 2',
};

const samplePoint = {
  id: 1,
  switch_id: 7,
  point_label: 'A-10',
  office: '250',
  port_number: 9,
  notes: 'מחשב',
  equipment_id: 4,
  accessory_id: null,
  employee_name: 'ניר',
  employee_email: 'nir@example.com',
  equipment_category: 'computer',
  equipment_manufacturer: 'Lenovo',
  equipment_model: 'E14',
};

let adminToken;
let viewerToken;

beforeAll(async () => {
  routeSql([]);
  adminToken = await loginAs(app, 'admin');
  viewerToken = await loginAs(app, 'viewer');
});

beforeEach(() => {
  __mockQuery.mockReset();
  __mockRelease.mockClear();
  routeSql([]);
});

const asAdmin = (req) => req.set('Authorization', `Bearer ${adminToken}`);
const asViewer = (req) => req.set('Authorization', `Bearer ${viewerToken}`);

// ---------- Switches ----------

describe('GET /api/switches', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/switches?building=הנדסה');
    expect(res.status).toBe(401);
  });

  it('lists switches filtered by building', async () => {
    routeSql([[SQL.listSwitches, { rows: [{ ...sampleSwitch, point_count: 2 }] }]]);

    const res = await asViewer(request(app).get('/api/switches').query({ building: 'הנדסה' }));

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(paramsOf(SQL.listSwitches)).toEqual(['הנדסה']);
  });
});

describe('POST /api/switches', () => {
  const validSwitch = { building: 'הנדסה', manufacturer: 'Cisco', name: 'SW-1', portCount: 24 };

  it('rejects viewer role', async () => {
    const res = await asViewer(request(app).post('/api/switches').send(validSwitch));
    expect(res.status).toBe(403);
  });

  it.each([
    [{ portCount: 0 }, 'invalid port count'],
    [{ manufacturer: '' }, 'missing manufacturer'],
    [{ building: '' }, 'missing building'],
    [{ macAddress: 'not-a-mac' }, 'invalid MAC'],
    [{ poePorts: 16 }, 'POE not in 12/24/48'],
    [{ poePorts: 48, portCount: 24 }, 'more POE ports than ports'],
  ])('rejects %o (%s)', async (overrides) => {
    const res = await asAdmin(
      request(app).post('/api/switches').send({ ...validSwitch, ...overrides })
    );

    expect(res.status).toBe(400);
    expect(__mockQuery).not.toHaveBeenCalled();
  });

  it('creates a switch, normalizes the MAC and records history in one transaction', async () => {
    routeSql([
      [SQL.insertSwitch, { rows: [{ ...sampleSwitch, mac_address: 'AA:BB:CC:DD:EE:FF', point_count: 0 }] }],
    ]);

    const res = await asAdmin(
      request(app).post('/api/switches').send({
        building: ' הנדסה ',
        manufacturer: 'Cisco',
        name: 'SW-1',
        macAddress: 'aabb.ccdd.eeff',
        ipAddress: '10.0.0.4',
        poePorts: '24',
        portCount: '48',
        location: ' ארון קומה 2 ',
      })
    );

    expect(res.status).toBe(201);
    expect(paramsOf(SQL.insertSwitch)).toEqual([
      'הנדסה', 'Cisco', 'SW-1', 'AA:BB:CC:DD:EE:FF', '10.0.0.4', 24, 48, 'ארון קומה 2',
    ]);
    expect(statementOrder()).toEqual(['BEGIN', 'INSERT', 'INSERT', 'COMMIT']);
    expect(__mockRelease).toHaveBeenCalledTimes(1);

    const entry = historyEntry();
    expect(entry).toMatchObject({
      entityType: 'switch',
      action: 'create',
      building: 'הנדסה',
      switchId: 7,
      switchName: 'SW-1',
      changedBy: 'admin',
    });
    expect(entry.changes).toContainEqual({ field: 'name', label: 'שם Switch', old: null, new: 'SW-1' });
    // Empty fields are not listed.
    expect(entry.changes.map((change) => change.field)).not.toContain('poe_ports');
  });

  it('allows a switch without POE', async () => {
    routeSql([[SQL.insertSwitch, { rows: [sampleSwitch] }]]);

    const res = await asAdmin(
      request(app).post('/api/switches').send({ ...validSwitch, poePorts: '' })
    );

    expect(res.status).toBe(201);
    expect(paramsOf(SQL.insertSwitch)[5]).toBeNull();
  });

  it('rolls back when the history insert fails', async () => {
    routeSql([
      [SQL.insertSwitch, { rows: [sampleSwitch] }],
      [SQL.insertHistory, new Error('history write failed')],
    ]);

    const res = await asAdmin(request(app).post('/api/switches').send(validSwitch));

    expect(res.status).toBe(500);
    expect(statementOrder()).toEqual(['BEGIN', 'INSERT', 'INSERT', 'ROLLBACK']);
    expect(__mockRelease).toHaveBeenCalledTimes(1);
  });
});

describe('PUT /api/switches/:id', () => {
  const validUpdate = {
    manufacturer: 'Cisco',
    name: 'SW-1',
    macAddress: 'aa-bb-cc-dd-ee-ff',
    ipAddress: '10.0.0.5',
    poePorts: '24',
    portCount: '24',
    location: 'ארון קומה 2',
  };

  it('rejects viewer role', async () => {
    const res = await asViewer(request(app).put('/api/switches/7').send(validUpdate));
    expect(res.status).toBe(403);
  });

  it('validates fields before touching the database', async () => {
    const res = await asAdmin(
      request(app).put('/api/switches/7').send({ ...validUpdate, manufacturer: '' })
    );

    expect(res.status).toBe(400);
    expect(__mockQuery).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown switch', async () => {
    const res = await asAdmin(request(app).put('/api/switches/99').send(validUpdate));
    expect(res.status).toBe(404);
  });

  it('refuses to shrink below a port that has a wall point', async () => {
    routeSql([[SQL.switchUsage, { rows: [{ ...sampleSwitch, point_count: 4, max_port: 14 }] }]]);

    const res = await asAdmin(
      request(app).put('/api/switches/7').send({ ...validUpdate, poePorts: '12', portCount: '12' })
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('14');
    expect(calls(SQL.updateSwitch)).toHaveLength(0);
  });

  it('updates the switch, keeps the point count and records only changed fields', async () => {
    routeSql([
      [SQL.switchUsage, { rows: [{ ...sampleSwitch, point_count: 4, max_port: 14 }] }],
      [
        SQL.updateSwitch,
        {
          rows: [
            { ...sampleSwitch, mac_address: 'AA:BB:CC:DD:EE:FF', ip_address: '10.0.0.5', poe_ports: 24 },
          ],
        },
      ],
    ]);

    const res = await asAdmin(request(app).put('/api/switches/7').send(validUpdate));

    expect(res.status).toBe(200);
    expect(res.body.row.point_count).toBe(4);
    expect(paramsOf(SQL.updateSwitch)).toEqual([
      'Cisco', 'SW-1', 'AA:BB:CC:DD:EE:FF', '10.0.0.5', 24, 24, 'ארון קומה 2', 7,
    ]);

    const entry = historyEntry();
    expect(entry).toMatchObject({ entityType: 'switch', action: 'update', switchId: 7 });
    expect(entry.changes).toEqual([
      { field: 'mac_address', label: 'כתובת MAC', old: null, new: 'AA:BB:CC:DD:EE:FF' },
      { field: 'ip_address', label: 'כתובת IP', old: '10.0.0.4', new: '10.0.0.5' },
      { field: 'poe_ports', label: 'POE', old: null, new: '24' },
    ]);
  });

  it('does not record history when nothing changed', async () => {
    routeSql([
      [SQL.switchUsage, { rows: [{ ...sampleSwitch, point_count: 0, max_port: 0 }] }],
      [SQL.updateSwitch, { rows: [sampleSwitch] }],
    ]);

    const res = await asAdmin(
      request(app)
        .put('/api/switches/7')
        .send({ manufacturer: 'Cisco', name: 'SW-1', ipAddress: '10.0.0.4', portCount: 24, location: 'ארון קומה 2' })
    );

    expect(res.status).toBe(200);
    expect(calls(SQL.insertHistory)).toHaveLength(0);
  });
});

describe('DELETE /api/switches/:id', () => {
  it('returns 404 for an unknown switch', async () => {
    const res = await asAdmin(request(app).delete('/api/switches/99'));
    expect(res.status).toBe(404);
    expect(calls(SQL.deleteSwitch)).toHaveLength(0);
  });

  it('deletes the switch and records how many points went with it', async () => {
    routeSql([[SQL.switchWithCount, { rows: [{ ...sampleSwitch, point_count: 3 }] }]]);

    const res = await asAdmin(request(app).delete('/api/switches/7'));

    expect(res.status).toBe(200);
    expect(paramsOf(SQL.deleteSwitch)).toEqual([7]);
    const entry = historyEntry();
    expect(entry).toMatchObject({ entityType: 'switch', action: 'delete', switchName: 'SW-1' });
    expect(entry.changes).toContainEqual({
      field: 'point_count',
      label: 'נקודות שנמחקו',
      old: '3',
      new: null,
    });
  });
});

// ---------- Wall points ----------

describe('POST /api/switches/:id/wall-points', () => {
  const post = (body, switchId = 7) =>
    asAdmin(request(app).post(`/api/switches/${switchId}/wall-points`).send(body));

  it('returns 404 for an unknown switch', async () => {
    const res = await post({ pointLabel: '250-1', portNumber: 3 }, 99);
    expect(res.status).toBe(404);
  });

  it('rejects a port outside the switch range', async () => {
    routeSql([[SQL.switchById, { rows: [sampleSwitch] }]]);

    const res = await post({ pointLabel: '250-1', portNumber: 25 });

    expect(res.status).toBe(400);
    expect(calls(SQL.insertPoint)).toHaveLength(0);
  });

  it('creates a wall point and records history inside the transaction', async () => {
    const created = {
      ...samplePoint,
      equipment_id: null,
      employee_name: null,
      notes: null,
      port_number: 3,
    };
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.insertPoint, { rows: [{ id: 1 }] }],
      [SQL.pointById, { rows: [created] }],
    ]);

    const res = await post({ pointLabel: 'A-10', office: '250', portNumber: '3' });

    expect(res.status).toBe(201);
    expect(paramsOf(SQL.insertPoint)).toEqual([7, 'A-10', '250', 3, null, null, null, null, null]);
    expect(res.body.row).toEqual(created);
    // The new point is read back on the transaction connection, before COMMIT.
    expect(statementOrder()).toEqual(['SELECT', 'BEGIN', 'INSERT', 'SELECT', 'INSERT', 'COMMIT']);

    const entry = historyEntry();
    expect(entry).toMatchObject({
      entityType: 'wall_point',
      action: 'create',
      building: 'הנדסה',
      switchId: 7,
      wallPointId: 1,
      switchName: 'SW-1',
      pointLabel: 'A-10',
    });
    expect(entry.changes).toEqual([
      { field: 'port_number', label: 'פורט', old: null, new: '3' },
      { field: 'point_label', label: 'נקודה בקיר', old: null, new: 'A-10' },
      { field: 'office', label: 'משרד', old: null, new: '250' },
    ]);
  });

  it('returns 409 when the port is already used', async () => {
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.insertPoint, uniqueViolation('wall_points_switch_port_unique')],
    ]);

    const res = await post({ pointLabel: '250-2', portNumber: 3 });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('פורט');
    expect(statementOrder()).toContain('ROLLBACK');
  });

  it('returns 409 when the device is already on another point', async () => {
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.equipmentLookup, { rows: [{ id: 4, name: 'ניר', email: null }] }],
      [SQL.insertPoint, uniqueViolation('wall_points_equipment_id_unique')],
    ]);

    const res = await post({ pointLabel: 'A-11', office: '250', portNumber: 4, equipmentId: 4 });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('ציוד');
  });

  it('links an employee from the same office', async () => {
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.employeeCheck, { rows: [{ '?column?': 1 }] }],
      [SQL.insertPoint, { rows: [{ id: 2 }] }],
      [SQL.pointById, { rows: [{ ...samplePoint, id: 2, equipment_id: null }] }],
    ]);

    const res = await post({
      pointLabel: 'A-10',
      office: '250',
      portNumber: 9,
      employeeName: ' ניר ',
      employeeEmail: 'nir@example.com',
    });

    expect(res.status).toBe(201);
    expect(paramsOf(SQL.employeeCheck)).toEqual(['הנדסה', '250', 'ניר', 'nir@example.com']);
    expect(paramsOf(SQL.insertPoint)).toEqual([
      7, 'A-10', '250', 9, null, 'ניר', 'nir@example.com', null, null,
    ]);
  });

  it('rejects an employee who is not registered in the point office', async () => {
    routeSql([[SQL.switchById, { rows: [sampleSwitch] }]]);

    const res = await post({
      pointLabel: 'A-24',
      office: '210',
      portNumber: 1,
      employeeName: 'ניר',
      employeeEmail: 'nir@example.com',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('210');
    expect(calls(SQL.insertPoint)).toHaveLength(0);
  });

  it('ignores an employee email without a name', async () => {
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.insertPoint, { rows: [{ id: 3 }] }],
      [SQL.pointById, { rows: [{ ...samplePoint, id: 3 }] }],
    ]);

    const res = await post({
      pointLabel: 'A-11',
      portNumber: 10,
      employeeName: '',
      employeeEmail: 'x@y.com',
    });

    expect(res.status).toBe(201);
    expect(paramsOf(SQL.insertPoint).slice(5)).toEqual([null, null, null, null]);
  });

  it('links equipment and takes the employee from it', async () => {
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.equipmentLookup, { rows: [{ id: 4, name: 'ניר בן יעקב', email: 'nir@example.com' }] }],
      [SQL.insertPoint, { rows: [{ id: 9 }] }],
      [SQL.pointById, { rows: [{ ...samplePoint, id: 9 }] }],
    ]);

    const res = await post({
      pointLabel: 'A-10',
      office: '250',
      portNumber: 9,
      equipmentId: '4',
      employeeName: 'someone else',
    });

    expect(res.status).toBe(201);
    expect(paramsOf(SQL.equipmentLookup)).toEqual([4, 'הנדסה', '250']);
    expect(paramsOf(SQL.insertPoint)).toEqual([
      7, 'A-10', '250', 9, null, 'ניר בן יעקב', 'nir@example.com', 4, null,
    ]);
    expect(historyEntry().changes).toContainEqual({
      field: 'device',
      label: 'ציוד',
      old: null,
      new: 'מחשב Lenovo E14',
    });
  });

  it('rejects equipment from another office', async () => {
    routeSql([[SQL.switchById, { rows: [sampleSwitch] }]]);

    const res = await post({ pointLabel: 'A-24', office: '210', portNumber: 1, equipmentId: 4 });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('210');
  });

  it('links an accessory from the same office', async () => {
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.accessoryCheck, { rows: [{ '?column?': 1 }] }],
      [SQL.insertPoint, { rows: [{ id: 10 }] }],
      [
        SQL.pointById,
        {
          rows: [
            {
              id: 10,
              point_label: 'A-12',
              accessory_id: 3,
              accessory_type: 'printer',
              accessory_manufacturer: 'HP',
              accessory_model: 'M404',
            },
          ],
        },
      ],
    ]);

    const res = await post({ pointLabel: 'A-12', office: '250', portNumber: 12, accessoryId: 3 });

    expect(res.status).toBe(201);
    expect(paramsOf(SQL.accessoryCheck)).toEqual([3, 'הנדסה', '250']);
    expect(paramsOf(SQL.insertPoint).slice(7)).toEqual([null, 3]);
    expect(historyEntry().changes).toContainEqual({
      field: 'device',
      label: 'ציוד',
      old: null,
      new: 'מדפסת HP M404',
    });
  });

  it.each([
    [{ equipmentId: 4, accessoryId: 3, office: '250' }, 'both device types'],
    [{ equipmentId: 4 }, 'device without office'],
    [{ employeeName: 'ניר' }, 'employee without office'],
    [{ equipmentId: 'abc', office: '250' }, 'invalid id'],
  ])('rejects %o (%s)', async (overrides) => {
    routeSql([[SQL.switchById, { rows: [sampleSwitch] }]]);

    const res = await post({ pointLabel: 'A-12', portNumber: 12, ...overrides });

    expect(res.status).toBe(400);
    expect(__mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe('PUT /api/wall-points/:id', () => {
  it('returns 404 for an unknown point', async () => {
    const res = await asAdmin(
      request(app).put('/api/wall-points/1').send({ pointLabel: 'A', portNumber: 1 })
    );
    expect(res.status).toBe(404);
  });

  it('updates a wall point and records the changed fields', async () => {
    const moved = { ...samplePoint, port_number: 12, notes: 'מחשב חדש' };
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.equipmentLookup, { rows: [{ id: 4, name: 'ניר', email: 'nir@example.com' }] }],
      [SQL.pointById, () => ({ rows: [calls(SQL.updatePoint).length ? moved : samplePoint] })],
    ]);

    const res = await asAdmin(
      request(app).put('/api/wall-points/1').send({
        pointLabel: 'A-10',
        office: '250',
        portNumber: 12,
        notes: 'מחשב חדש',
        equipmentId: 4,
      })
    );

    expect(res.status).toBe(200);
    expect(paramsOf(SQL.updatePoint)).toEqual([
      'A-10', '250', 12, 'מחשב חדש', 'ניר', 'nir@example.com', 4, null, 1,
    ]);
    expect(res.body.row).toEqual(moved);

    const entry = historyEntry();
    expect(entry).toMatchObject({
      entityType: 'wall_point',
      action: 'update',
      wallPointId: 1,
      pointLabel: 'A-10',
    });
    expect(entry.changes).toEqual([
      { field: 'port_number', label: 'פורט', old: '9', new: '12' },
      { field: 'notes', label: 'הערות', old: 'מחשב', new: 'מחשב חדש' },
    ]);
  });

  it('records a device being unlinked', async () => {
    const unlinked = {
      ...samplePoint,
      equipment_id: null,
      equipment_category: null,
      equipment_manufacturer: null,
      equipment_model: null,
      employee_name: null,
      employee_email: null,
    };
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.pointById, () => ({ rows: [calls(SQL.updatePoint).length ? unlinked : samplePoint] })],
    ]);

    const res = await asAdmin(
      request(app)
        .put('/api/wall-points/1')
        .send({ pointLabel: 'A-10', office: '250', portNumber: 9, notes: 'מחשב' })
    );

    expect(res.status).toBe(200);
    expect(historyEntry().changes).toEqual([
      { field: 'device', label: 'ציוד', old: 'מחשב Lenovo E14', new: null },
      { field: 'employee_name', label: 'עובד', old: 'ניר', new: null },
    ]);
  });

  it('does not record history when nothing changed', async () => {
    const plain = { ...samplePoint, equipment_id: null, employee_name: null, employee_email: null };
    routeSql([
      [SQL.switchById, { rows: [sampleSwitch] }],
      [SQL.pointById, { rows: [plain] }],
    ]);

    const res = await asAdmin(
      request(app)
        .put('/api/wall-points/1')
        .send({ pointLabel: 'A-10', office: '250', portNumber: 9, notes: 'מחשב' })
    );

    expect(res.status).toBe(200);
    expect(calls(SQL.insertHistory)).toHaveLength(0);
  });
});

describe('DELETE /api/wall-points/:id', () => {
  it('returns 404 for a missing wall point', async () => {
    const res = await asAdmin(request(app).delete('/api/wall-points/1'));
    expect(res.status).toBe(404);
    expect(calls(SQL.deletePoint)).toHaveLength(0);
  });

  it('deletes the point and keeps what was on it in history', async () => {
    routeSql([
      [SQL.pointById, { rows: [samplePoint] }],
      [SQL.switchById, { rows: [sampleSwitch] }],
    ]);

    const res = await asAdmin(request(app).delete('/api/wall-points/1'));

    expect(res.status).toBe(200);
    expect(paramsOf(SQL.deletePoint)).toEqual([1]);
    const entry = historyEntry();
    expect(entry).toMatchObject({
      entityType: 'wall_point',
      action: 'delete',
      wallPointId: 1,
      pointLabel: 'A-10',
    });
    expect(entry.changes).toContainEqual({ field: 'port_number', label: 'פורט', old: '9', new: null });
    expect(entry.changes).toContainEqual({
      field: 'device',
      label: 'ציוד',
      old: 'מחשב Lenovo E14',
      new: null,
    });
  });
});

describe('GET /api/equipment/:id/wall-points', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/equipment/5/wall-points');
    expect(res.status).toBe(401);
  });

  it('returns the wall points linked to the equipment', async () => {
    const linked = { id: 2, point_label: 'A-10', port_number: 9, switch_name: 'Handasa01', direct: true };
    routeSql([[SQL.equipmentPoints, { rows: [linked] }]]);

    const res = await asViewer(request(app).get('/api/equipment/5/wall-points'));

    expect(res.status).toBe(200);
    expect(res.body).toEqual([linked]);
    expect(paramsOf(SQL.equipmentPoints)).toEqual(['5']);
  });
});

// ---------- History ----------

describe('GET /api/network-history', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/network-history?building=הנדסה');
    expect(res.status).toBe(401);
  });

  it('requires a filter', async () => {
    const res = await asViewer(request(app).get('/api/network-history'));
    expect(res.status).toBe(400);
  });

  it.each([
    [{ building: 'הנדסה' }, ['הנדסה', null, null]],
    [{ switchId: '7' }, [null, 7, null]],
    [{ wallPointId: '1' }, [null, null, 1]],
  ])('filters by %o', async (query, expectedParams) => {
    routeSql([[SQL.selectHistory, { rows: [{ id: 1, action: 'create' }] }]]);

    const res = await asViewer(request(app).get('/api/network-history').query(query));

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: 1, action: 'create' }]);
    expect(paramsOf(SQL.selectHistory)).toEqual(expectedParams);
  });
});
