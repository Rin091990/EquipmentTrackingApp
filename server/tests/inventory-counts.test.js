jest.mock('pg');

const request = require('supertest');
const { __mockQuery } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');
const {
  normalizeSerial,
  needsLocationUpdate,
  buildCountView,
  scanMessage,
} = require('../inventoryCounts');

const count = { id: 1, building: 'הנדסה', office: null, status: 'open', started_by: 'admin' };

const itemRow = (overrides) => ({
  id: 10,
  count_id: 1,
  equipment_id: 4,
  result: 'pending',
  category: 'computer',
  manufacturer: 'Lenovo',
  model: 'E14',
  serial_number: 'SN-4',
  inventory_serial: 'INV-4',
  employee_name: 'ניר',
  registered_building: 'הנדסה',
  registered_office: '250',
  registered_status: 'active',
  found_office: null,
  scanned_value: null,
  location_applied_at: null,
  ...overrides,
});

describe('inventory helpers', () => {
  it('normalizes serials without spaces or case', () => {
    expect(normalizeSerial('  sn- 4 a ')).toBe('SN-4A');
    expect(normalizeSerial(null)).toBe('');
  });

  it.each([
    ['found in its office', { result: 'found', found_office: '250' }, false],
    ['found in another office', { result: 'found', found_office: '210' }, true],
    ['already moved', { result: 'found', found_office: '210', location_applied_at: new Date() }, false],
    ['not found yet', { result: 'pending' }, false],
    ['from another building', { result: 'unexpected', registered_building: 'מחשוב', found_office: '250' }, true],
    ['available item', { result: 'unexpected', registered_status: 'available', registered_building: null, registered_office: null, found_office: '250' }, false],
    ['not in the system', { result: 'unknown', equipment_id: null, found_office: '250' }, false],
  ])('needsLocationUpdate: %s', (_label, overrides, expected) => {
    expect(needsLocationUpdate(count, itemRow(overrides))).toBe(expected);
  });

  it('summarizes expected, found, misplaced and extra items', () => {
    const view = buildCountView(count, [
      itemRow({ id: 1, result: 'found', found_office: '250' }),
      itemRow({ id: 2, result: 'found', found_office: '210' }),
      itemRow({ id: 3, result: 'missing' }),
      itemRow({ id: 4, result: 'pending' }),
      itemRow({ id: 5, result: 'unexpected', registered_building: 'מחשוב', found_office: '250' }),
      itemRow({ id: 6, result: 'unknown', equipment_id: null, scanned_value: 'X', found_office: '250' }),
    ]);
    expect(view.summary).toEqual({
      expected: 4,
      found: 2,
      misplaced: 2,
      missing: 1,
      pending: 1,
      unexpected: 1,
      unknown: 1,
    });
    expect(view.items[1]).toMatchObject({ id: 2, needsLocationUpdate: true, foundOffice: '210' });
  });

  it.each([
    ['found', {}, 'נמצא: מחשב Lenovo E14 · ניר'],
    ['misplaced', { foundOffice: '210' }, 'נמצא במשרד 210, רשום במבנה הנדסה, משרד 250'],
    ['already', {}, 'כבר נספר: מחשב Lenovo E14'],
    ['unexpected', { registeredBuilding: 'מחשוב', registeredOffice: '12' }, 'רשום במבנה מחשוב, משרד 12'],
    ['unexpected', { registeredStatus: 'scrapped' }, 'רשום כנגרט'],
    ['unknown', { equipmentId: null }, 'הערך ABC לא קיים במערכת'],
  ])('scanMessage(%s)', (outcome, overrides, text) => {
    const item = {
      equipmentId: 4,
      category: 'computer',
      manufacturer: 'Lenovo',
      model: 'E14',
      employeeName: 'ניר',
      registeredBuilding: 'הנדסה',
      registeredOffice: '250',
      registeredStatus: 'active',
      ...overrides,
    };
    expect(scanMessage(outcome, item, 'ABC')).toContain(text);
  });
});

const SQL = {
  openCount: /FROM inventory_counts\s+WHERE status = 'open' AND building = \$1/,
  insertCount: /INSERT INTO inventory_counts/,
  snapshot: /INSERT INTO inventory_count_items[\s\S]*FROM forms f/,
  countById: /SELECT \* FROM inventory_counts WHERE id = \$1/,
  itemsOfCount: /SELECT \* FROM inventory_count_items WHERE count_id = \$1 ORDER BY/,
  itemInCount: /WHERE count_id = \$1\s+AND \(UPPER/,
  itemById: /FROM inventory_count_items WHERE id = \$1 AND count_id = \$2/,
  formsBySerial: /SELECT \* FROM forms\s+WHERE UPPER/,
  updateItem: /UPDATE inventory_count_items\s+SET result = \$1/,
  insertExtra: /INSERT INTO inventory_count_items[\s\S]*VALUES/,
  markMissing: /SET result = 'missing'/,
  closeCount: /SET status = 'done'/,
  formById: /SELECT \* FROM forms WHERE id = \$1 FOR UPDATE/,
  moveForm: /UPDATE forms SET building = \$1, office = \$2/,
  itemHistory: /INSERT INTO item_history/,
  applied: /SET location_applied_at/,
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

const send = (method, url, body, token = adminToken) =>
  request(app)[method](`/api${url}`).set('Authorization', `Bearer ${token}`).send(body);

describe('POST /api/inventory-counts', () => {
  it('snapshots the active equipment of the building', async () => {
    routeSql([
      [SQL.insertCount, { rows: [count] }],
      [SQL.snapshot, { rows: [{ id: 10 }, { id: 11 }] }],
      [SQL.countById, { rows: [count] }],
      [SQL.itemsOfCount, { rows: [itemRow({ id: 10 }), itemRow({ id: 11, equipment_id: 5 })] }],
    ]);

    const res = await send('post', '/inventory-counts', { building: ' הנדסה ', office: '' });

    expect(res.status).toBe(201);
    expect(res.body.count.summary.expected).toBe(2);
    expect(callsOf(SQL.snapshot)[0][1]).toEqual([1, 'הנדסה', null]);
  });

  it.each([
    ['no building', {}, [], 400],
    ['an open count for the same place', { building: 'הנדסה' }, [[SQL.openCount, { rows: [{ id: 3 }] }]], 409],
    ['no active equipment', { building: 'הנדסה' }, [[SQL.insertCount, { rows: [count] }]], 400],
  ])('refuses %s', async (_label, body, routes, status) => {
    routeSql(routes);
    const res = await send('post', '/inventory-counts', body);
    expect(res.status).toBe(status);
    expect(callsOf(/^COMMIT/)).toHaveLength(0);
  });

  it('is admin only', async () => {
    const res = await send('post', '/inventory-counts', { building: 'הנדסה' }, viewerToken);
    expect(res.status).toBe(403);
  });
});

describe('POST /api/inventory-counts/:id/scan', () => {
  const routes = (extra = []) => [
    ...extra,
    [SQL.countById, { rows: [count] }],
    [SQL.itemsOfCount, { rows: [itemRow({ result: 'found', found_office: '250' })] }],
  ];
  const scan = (body) => send('post', '/inventory-counts/1/scan', body);

  it('marks an expected item as found in the scanned office', async () => {
    routeSql(
      routes([
        [SQL.itemInCount, { rows: [itemRow()] }],
        [SQL.updateItem, (params) => ({ rows: [itemRow({ result: params[0], found_office: params[1] })] })],
      ])
    );

    const res = await scan({ value: ' sn-4 ', office: '250' });

    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('found');
    expect(callsOf(SQL.itemInCount)[0][1]).toEqual([1, 'SN-4']);
    expect(callsOf(SQL.updateItem)[0][1].slice(0, 2)).toEqual(['found', '250']);
  });

  it('reports an item found in another office', async () => {
    routeSql(
      routes([
        [SQL.itemInCount, { rows: [itemRow()] }],
        [SQL.updateItem, (params) => ({ rows: [itemRow({ result: params[0], found_office: params[1] })] })],
      ])
    );

    const res = await scan({ value: 'INV-4', office: '210' });

    expect(res.body.outcome).toBe('misplaced');
  });

  it('reports a second scan in the same office', async () => {
    routeSql(
      routes([
        [SQL.itemInCount, { rows: [itemRow({ result: 'found', found_office: '250' })] }],
        [SQL.updateItem, { rows: [itemRow({ result: 'found', found_office: '250' })] }],
      ])
    );

    expect((await scan({ value: 'SN-4', office: '250' })).body.outcome).toBe('already');
  });

  it('adds equipment registered elsewhere as unexpected', async () => {
    routeSql(
      routes([
        [SQL.formsBySerial, { rows: [{ id: 9, serial_number: 'SN-9', name: 'דנה', building: 'מחשוב', office: '12', status: 'active', category: 'computer' }] }],
        [SQL.insertExtra, { rows: [itemRow({ id: 12, equipment_id: 9, result: 'unexpected' })] }],
        [SQL.itemsOfCount, { rows: [itemRow({ id: 12, equipment_id: 9, result: 'unexpected', found_office: '250' })] }],
      ])
    );

    const res = await scan({ value: 'SN-9', office: '250' });

    expect(res.body.outcome).toBe('unexpected');
    const params = callsOf(SQL.insertExtra)[0][1];
    expect(params.slice(0, 2)).toEqual([1, 9]);
    expect(params.slice(10, 12)).toEqual(['active', '250']);
  });

  it('adds a value that is not in the system as unknown', async () => {
    const unknown = itemRow({ id: 13, equipment_id: null, result: 'unknown', scanned_value: 'NOPE' });
    routeSql(
      routes([
        [SQL.insertExtra, { rows: [unknown] }],
        [SQL.itemsOfCount, { rows: [unknown] }],
      ])
    );

    const res = await scan({ value: 'NOPE', office: '250' });

    expect(res.body.outcome).toBe('unknown');
    expect(callsOf(SQL.insertExtra)[0][1]).toEqual([1, '250', 'NOPE', 'admin']);
  });

  it.each([
    ['an empty value', { value: '  ', office: '250' }, [], 400],
    ['a missing office', { value: 'SN-4' }, [], 400],
    ['a finished count', { value: 'SN-4', office: '250' }, [[SQL.countById, { rows: [{ ...count, status: 'done' }] }]], 400],
    ['an office outside an office count', { value: 'SN-4', office: '210' }, [[SQL.countById, { rows: [{ ...count, office: '250' }] }]], 400],
    ['an unknown count', { value: 'SN-4', office: '250' }, [[SQL.countById, { rows: [] }]], 404],
  ])('refuses %s', async (_label, body, extra, status) => {
    routeSql(routes(extra));
    const res = await scan(body);
    expect(res.status).toBe(status);
    expect(callsOf(SQL.updateItem)).toHaveLength(0);
    expect(callsOf(SQL.insertExtra)).toHaveLength(0);
  });

  it('is admin only', async () => {
    const res = await send('post', '/inventory-counts/1/scan', { value: 'SN-4', office: '250' }, viewerToken);
    expect(res.status).toBe(403);
  });
});

describe('finishing and correcting a count', () => {
  it('marks what was not found as missing and closes the count', async () => {
    routeSql([
      [SQL.countById, { rows: [count] }],
      [SQL.itemsOfCount, { rows: [itemRow({ result: 'missing' })] }],
    ]);

    const res = await send('post', '/inventory-counts/1/finish');

    expect(res.status).toBe(200);
    expect(callsOf(SQL.markMissing)).toHaveLength(1);
    expect(callsOf(SQL.closeCount)[0][1]).toEqual(['admin', '1']);
    expect(res.body.count.summary.missing).toBe(1);
  });

  it('removes only scans that were not expected', async () => {
    routeSql([
      [SQL.countById, { rows: [count] }],
      [SQL.itemById, { rows: [itemRow({ result: 'found' })] }],
    ]);
    const res = await send('delete', '/inventory-counts/1/items/10');
    expect(res.status).toBe(400);
    expect(callsOf(/DELETE FROM inventory_count_items/)).toHaveLength(0);
  });

  it('marks an expected item found by hand in its registered office', async () => {
    routeSql([
      [SQL.countById, { rows: [count] }],
      [SQL.itemById, { rows: [itemRow()] }],
    ]);
    const res = await send('patch', '/inventory-counts/1/items/10', { result: 'found' });
    expect(res.status).toBe(200);
    expect(callsOf(/SET result = 'found', found_office = \$1/)[0][1]).toEqual(['250', 'admin', 10]);
  });
});

describe('POST /api/inventory-counts/:id/items/:itemId/apply-location', () => {
  const misplaced = itemRow({ result: 'found', found_office: '210' });
  const form = { id: 4, name: 'ניר', email: 'nir@example.com', building: 'הנדסה', office: '250', status: 'active', category: 'computer' };
  const routes = (item = misplaced, formRow = form) => [
    [SQL.countById, { rows: [count] }],
    [SQL.itemById, { rows: [item] }],
    [SQL.formById, { rows: [formRow].filter(Boolean) }],
    [SQL.moveForm, (params) => ({ rows: [{ ...form, building: params[0], office: params[1] }] })],
  ];
  const apply = () => send('post', '/inventory-counts/1/items/10/apply-location');

  it('moves the equipment to where it was found, with history', async () => {
    routeSql(routes());

    const res = await apply();

    expect(res.status).toBe(200);
    expect(callsOf(SQL.moveForm)[0][1]).toEqual(['הנדסה', '210', 4]);
    expect(callsOf(SQL.itemHistory)).toHaveLength(1);
    expect(callsOf(SQL.applied)).toHaveLength(1);
    // Wall points of the old office are released first.
    const sqls = __mockQuery.mock.calls.map(([sql]) => sql);
    expect(sqls.findIndex((sql) => /WHERE p\.equipment_id = ANY/.test(sql))).toBeLessThan(
      sqls.findIndex((sql) => SQL.moveForm.test(sql))
    );
  });

  it.each([
    ['an item found in its own office', [itemRow({ result: 'found', found_office: '250' })], 400],
    ['equipment that changed since the count', [misplaced, { ...form, office: '300' }], 409],
    ['equipment that was deleted', [misplaced, null], 404],
  ])('refuses %s', async (_label, args, status) => {
    routeSql(routes(...args));
    const res = await apply();
    expect(res.status).toBe(status);
    expect(callsOf(SQL.moveForm)).toHaveLength(0);
  });
});
