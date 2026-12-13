jest.mock('pg');

const request = require('supertest');
const XLSX = require('xlsx');
const { __mockQuery } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');
const { buildAlerts, readSettings } = require('../equipmentAlerts');
const { parsePurchaseFile, planPurchaseImport } = require('../purchaseImport');

const laptop = {
  id: 4,
  name: 'ניר',
  email: 'nir@example.com',
  building: 'הנדסה',
  office: '250',
  category: 'computer',
  manufacturer: 'Lenovo',
  model: 'E14',
  serial_number: 'SN-4',
  inventory_serial: 'INV-4',
  status: 'active',
  purchase_date: null,
  warranty_until: null,
  supplier: null,
};

const workbook = (rows) => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'רכש');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
};

describe('readSettings', () => {
  it('uses defaults for missing or out of range values', () => {
    expect(readSettings({})).toEqual({ warrantyDays: 60, ageYears: 4 });
    expect(readSettings({ warrantyDays: '30', ageYears: '5' })).toEqual({ warrantyDays: 30, ageYears: 5 });
    expect(readSettings({ warrantyDays: '0', ageYears: 'x' })).toEqual({ warrantyDays: 60, ageYears: 4 });
  });
});

describe('buildAlerts', () => {
  const row = (overrides) => ({ ...laptop, warranty_days_left: null, age_years: null, ...overrides });
  const alerts = buildAlerts(
    [
      row({ id: 1, warranty_until: '2027-01-20', warranty_days_left: 38 }),
      row({ id: 2, warranty_until: '2026-12-20', warranty_days_left: 7 }),
      row({ id: 3, warranty_until: '2027-06-01', warranty_days_left: 170 }),
      row({ id: 4, warranty_until: '2026-01-01', warranty_days_left: -346 }),
      row({ id: 5, warranty_until: '2026-11-01', warranty_days_left: -42 }),
      row({ id: 6, purchase_date: '2020-03-01', age_years: 6 }),
      row({ id: 7, purchase_date: '2022-12-01', age_years: 4 }),
      row({ id: 8, purchase_date: '2024-01-01', age_years: 2 }),
      row({ id: 9, category: 'phone', purchase_date: '2018-01-01', age_years: 8 }),
    ],
    { warrantyDays: 60, ageYears: 4 }
  );

  it('lists warranties ending soon, nearest first', () => {
    expect(alerts.warrantyExpiring.map((item) => item.id)).toEqual([2, 1]);
  });

  it('lists expired warranties, most recent first', () => {
    expect(alerts.warrantyExpired.map((item) => item.id)).toEqual([5, 4]);
  });

  it('lists computers at or over the age limit, oldest first', () => {
    expect(alerts.aging.map((item) => item.id)).toEqual([6, 7]);
  });

  it('counts items without a purchase date', () => {
    expect(alerts.counts).toEqual({
      warrantyExpiring: 2,
      warrantyExpired: 2,
      aging: 2,
      missingPurchaseDate: 5,
      total: 9,
    });
  });
});

describe('parsePurchaseFile', () => {
  it('finds the header row and reads Excel and text dates', () => {
    const parsed = parsePurchaseFile(
      workbook([
        ['דוח רכש 2024'],
        ['סיריאל', 'תאריך רכישה', 'אחריות עד', 'ספק'],
        ['sn-4 ', 45306, '14/01/2027', ' Bynet '],
        ['', '', '', ''],
        ['SN-5', '31/02/2024', '', ''],
      ])
    );

    expect(parsed.columns).toEqual(['serial', 'purchaseDate', 'warrantyUntil', 'supplier']);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      rowNumber: 3,
      serial: 'SN-4',
      values: { purchase_date: '2024-01-15', warranty_until: '2027-01-14', supplier: 'Bynet' },
      errors: [],
    });
    expect(parsed.rows[1]).toMatchObject({ rowNumber: 5, errors: ['תאריך רכישה לא תקין: 31/02/2024'] });
  });

  it('refuses a file without the needed columns', () => {
    expect(parsePurchaseFile(workbook([['שם', 'משרד']])).error).toContain('לא נמצאה שורת כותרות');
    expect(parsePurchaseFile(Buffer.from('not excel')).error).toBeTruthy();
  });
});

describe('manufacturer warranty reports', () => {
  // Shaped like a manufacturer export: English headers, US dates, one row per coverage.
  const report = (rows) =>
    workbook([['Serial Number', 'Machine Type', 'Product', 'Start Date', 'End Date', 'Status'], ...rows]);

  it('reads English headers and detects month/day dates', () => {
    const parsed = parsePurchaseFile(
      report([
        ['pf2abc12', '20T6', 'ThinkPad', '03/14/2021', '03/13/2024', 'Expired'],
        ['PF2ABC12', '20T6', 'ThinkPad', '03/14/2021', '03/13/2026', 'Active'],
        ['PF2XYZ99', '20T6', 'ThinkPad', '', '', ''],
      ])
    );
    expect(parsed.columns).toEqual(['serial', 'purchaseDate', 'warrantyUntil']);
    expect(parsed).toMatchObject({ dateOrder: 'mdy', dateOrderSource: 'file' });
    expect(parsed.rows[0].values).toEqual({ purchase_date: '2021-03-14', warranty_until: '2024-03-13' });

    const { items, summary } = planPurchaseImport(parsed.rows, [
      { ...laptop, serial_number: 'PF2ABC12' },
      { ...laptop, id: 5, serial_number: 'PF2XYZ99' },
    ]);
    // The latest coverage end wins.
    expect(items[0]).toMatchObject({
      action: 'update',
      values: { purchase_date: '2021-03-14', warranty_until: '2026-03-13' },
      mergedRows: [3],
    });
    expect(items[1]).toMatchObject({ action: 'merged' });
    expect(items[2]).toMatchObject({ action: 'empty' });
    expect(summary).toMatchObject({ update: 1, merged: 1, empty: 1 });
  });

  it('defaults to day/month when the file cannot tell, and can be forced', () => {
    const file = report([['A1', '', '', '01/02/2024', '01/02/2027', '']]);
    expect(parsePurchaseFile(file)).toMatchObject({ dateOrder: 'dmy', dateOrderSource: 'default' });
    expect(parsePurchaseFile(file).rows[0].values.purchase_date).toBe('2024-02-01');
    const forced = parsePurchaseFile(file, { dateOrder: 'mdy' });
    expect(forced).toMatchObject({ dateOrder: 'mdy', dateOrderSource: 'chosen' });
    expect(forced.rows[0].values.purchase_date).toBe('2024-01-02');
  });

  it('refuses a file mixing both orders unless one is chosen', () => {
    const file = report([
      ['A1', '', '', '25/01/2024', '', ''],
      ['A2', '', '', '01/25/2024', '', ''],
    ]);
    expect(parsePurchaseFile(file).error).toContain('יום/חודש וגם בפורמט חודש/יום');
    expect(parsePurchaseFile(file, { dateOrder: 'dmy' }).rows[1].errors).toHaveLength(1);
  });
});

describe('planPurchaseImport', () => {
  const equipment = [
    { ...laptop, supplier: 'Bynet' },
    { ...laptop, id: 5, serial_number: 'SN-5', inventory_serial: 'INV-5', purchase_date: '2024-01-01' },
    { ...laptop, id: 6, serial_number: 'SN-6', inventory_serial: 'INV-6', warranty_until: '2025-01-01' },
  ];
  const row = (rowNumber, keys, values = {}, errors = []) => ({
    rowNumber,
    serial: keys.serial || '',
    inventory: keys.inventory || '',
    key: keys.serial || keys.inventory || '',
    values,
    errors,
  });

  const { items, summary } = planPurchaseImport(
    [
      row(2, { serial: 'SN-4' }, { purchase_date: '2024-01-15' }),
      row(3, { inventory: 'INV-5' }, { purchase_date: '2024-01-01' }),
      row(4, { serial: 'SN-404' }, { supplier: 'X' }),
      row(5, { serial: 'SN-4' }, { supplier: 'Y' }),
      row(6, { serial: 'SN-6' }, { purchase_date: '2025-06-01' }),
      row(7, { serial: 'SN-5', inventory: 'INV-6' }, { supplier: 'Z' }),
      row(8, {}, { supplier: 'Z' }),
    ],
    equipment
  );

  it('prefers the column the value was given in, and reports real duplicates', () => {
    const twins = [
      { ...laptop, id: 1, serial_number: 'A1', inventory_serial: 'B2' },
      { ...laptop, id: 2, serial_number: 'B2', inventory_serial: 'C3' },
      { ...laptop, id: 3, serial_number: 'D4', inventory_serial: null },
      { ...laptop, id: 4, serial_number: 'D4', inventory_serial: 'E5' },
    ];
    const result = planPurchaseImport(
      [
        row(2, { serial: 'B2' }, { supplier: 'X' }),
        row(3, { inventory: 'B2' }, { supplier: 'X' }),
        row(4, { serial: 'D4' }, { supplier: 'X' }),
        row(5, { serial: 'D4', inventory: 'E5' }, { supplier: 'X' }),
      ],
      twins
    ).items;
    expect(result.map((entry) => entry.equipmentId ?? entry.action)).toEqual([2, 1, 'invalid', 4]);
    expect(result[2].error).toContain('2 פריטים במערכת');
  });

  it('updates only the given fields, merging rows of the same item', () => {
    // Rows 2 and 5 are the same item: the date comes from row 2, the supplier from row 5.
    expect(items[0]).toMatchObject({
      action: 'update',
      equipmentId: 4,
      values: { purchase_date: '2024-01-15', warranty_until: null, supplier: 'Y' },
      mergedRows: [5],
      changes: [
        { field: 'purchase_date', label: 'תאריך רכישה', old: null, new: '2024-01-15' },
        { field: 'supplier', label: 'ספק', old: 'Bynet', new: 'Y' },
      ],
    });
  });

  it.each([
    [1, 'unchanged', undefined],
    [2, 'not_found', 'לא נמצא ציוד'],
    [3, 'merged', undefined],
    [4, 'invalid', 'מוקדם מתאריך הרכישה'],
    [5, 'invalid', 'פריטים שונים'],
    [6, 'invalid', 'חסר סיריאל'],
  ])('row %i -> %s', (index, action, error) => {
    expect(items[index].action).toBe(action);
    if (error) expect(items[index].error).toContain(error);
  });

  it('summarizes the actions', () => {
    expect(summary).toEqual({ update: 1, unchanged: 1, merged: 1, not_found: 1, invalid: 3, empty: 0 });
    expect(items[3].note).toBe('אוחד עם שורה 2');
  });
});

const routeSql = (routes) => {
  __mockQuery.mockImplementation(async (sql, params) => {
    const match = routes.find(([pattern]) => pattern.test(sql));
    if (!match) return { rows: [], rowCount: 0 };
    const answer = match[1];
    return typeof answer === 'function' ? answer(params, sql) : answer;
  });
};
const callsOf = (pattern) => __mockQuery.mock.calls.filter(([sql]) => pattern.test(sql));

const SQL = {
  formForUpdate: /SELECT \* FROM forms WHERE id = \$1 FOR UPDATE/,
  allForms: /SELECT \* FROM forms ORDER BY id/,
  updatePurchase: /UPDATE forms SET purchase_date = \$1/,
  itemHistory: /INSERT INTO item_history/,
  alerts: /\(warranty_until - CURRENT_DATE\)/,
};

// UPDATE ... RETURNING * of the row the route locked (base), with the new purchase details.
const echoPurchase = (base = laptop) => (params) => ({
  rows: [{ ...base, purchase_date: params[0], warranty_until: params[1], supplier: params[2] }],
});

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

describe('PATCH /api/equipment/:id/purchase', () => {
  const patch = (body, token = adminToken) =>
    request(app).patch('/api/equipment/4/purchase').set('Authorization', `Bearer ${token}`).send(body);

  it('saves purchase details with history, also for available equipment', async () => {
    routeSql([
      [SQL.formForUpdate, { rows: [{ ...laptop, status: 'available' }] }],
      [SQL.updatePurchase, echoPurchase({ ...laptop, status: 'available' })],
    ]);

    const res = await patch({ purchaseDate: '2024-01-15', warrantyUntil: '2027-01-14', supplier: 'Bynet' });

    expect(res.status).toBe(200);
    expect(callsOf(SQL.updatePurchase)[0][1]).toEqual(['2024-01-15', '2027-01-14', 'Bynet', 4]);
    const [, history] = callsOf(SQL.itemHistory)[0];
    expect(history[3]).toBe('תאריך רכישה, אחריות עד, ספק');
  });

  it('clears fields sent empty', async () => {
    routeSql([
      [SQL.formForUpdate, { rows: [{ ...laptop, supplier: 'Bynet' }] }],
      [SQL.updatePurchase, echoPurchase()],
    ]);
    await patch({ purchaseDate: '', warrantyUntil: '', supplier: '' });
    expect(callsOf(SQL.updatePurchase)[0][1]).toEqual([null, null, null, 4]);
  });

  it.each([
    ['an invalid date', { purchaseDate: '2024-02-30' }, 400],
    ['a warranty ending before the purchase', { purchaseDate: '2025-01-01', warrantyUntil: '2024-01-01' }, 400],
  ])('refuses %s', async (_label, body, status) => {
    const res = await patch(body);
    expect(res.status).toBe(status);
    expect(callsOf(SQL.updatePurchase)).toHaveLength(0);
  });

  it('returns 404 for unknown equipment and 403 for viewers', async () => {
    expect((await patch({ supplier: 'X' })).status).toBe(404);
    expect((await patch({ supplier: 'X' }, viewerToken)).status).toBe(403);
  });
});

describe('GET /api/equipment-alerts', () => {
  it('returns alerts for logged in users with the requested limits', async () => {
    routeSql([[SQL.alerts, { rows: [{ ...laptop, warranty_until: '2026-12-20', warranty_days_left: 7 }] }]]);

    const res = await request(app)
      .get('/api/equipment-alerts?warrantyDays=30')
      .set('Authorization', `Bearer ${viewerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.settings).toEqual({ warrantyDays: 30, ageYears: 4 });
    expect(res.body.warrantyExpiring[0]).toMatchObject({ id: 4, warrantyUntil: '2026-12-20', warrantyDaysLeft: 7 });
  });
});

describe('POST /api/equipment/purchase-import', () => {
  const file = workbook([
    ['סיריאל', 'תאריך רכישה', 'אחריות עד', 'ספק'],
    ['SN-4', '15/01/2024', '14/01/2027', 'Bynet'],
    ['SN-404', '15/01/2024', '', ''],
  ]);
  const upload = (query = '', token = adminToken) =>
    request(app)
      .post(`/api/equipment/purchase-import${query}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/octet-stream')
      .send(file);

  it('previews without writing', async () => {
    routeSql([[SQL.allForms, { rows: [laptop] }]]);

    const res = await upload();

    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(false);
    expect(res.body.summary).toMatchObject({ update: 1, not_found: 1 });
    expect(callsOf(SQL.updatePurchase)).toHaveLength(0);
    expect(callsOf(SQL.allForms)[0][0]).not.toMatch(/FOR UPDATE/);
  });

  it('applies the updates with history in one transaction', async () => {
    routeSql([
      [SQL.allForms, { rows: [laptop] }],
      [SQL.updatePurchase, echoPurchase()],
    ]);

    const res = await upload('?apply=1');

    expect(res.status).toBe(200);
    expect(res.body.message).toBe('עודכנו פרטי רכישה ל-1 פריטים');
    expect(callsOf(SQL.allForms)[0][0]).toMatch(/FOR UPDATE/);
    expect(callsOf(SQL.updatePurchase)[0][1]).toEqual(['2024-01-15', '2027-01-14', 'Bynet', 4]);
    expect(callsOf(SQL.itemHistory)).toHaveLength(1);
    expect(callsOf(/^COMMIT/)).toHaveLength(1);
  });

  it('refuses an empty upload and viewers', async () => {
    const empty = await request(app)
      .post('/api/equipment/purchase-import')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Content-Type', 'application/octet-stream');
    expect(empty.status).toBe(400);
    expect((await upload('', viewerToken)).status).toBe(403);
  });
});

describe('GET /api/equipment/warranty-lookup-export', () => {
  const download = (query = '', token = adminToken) =>
    request(app)
      .get(`/api/equipment/warranty-lookup-export${query}`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  it('lists serials and machine types, with our details on a second sheet', async () => {
    routeSql([
      [
        /FROM forms\s+WHERE status IN/,
        {
          rows: [
            { ...laptop, model: '20T6S0A100', serial_number: 'PF2ABC12' },
            { ...laptop, id: 5, model: 'E14', serial_number: 'PF2XYZ99', status: 'available', name: null },
          ],
        },
      ],
    ]);

    const res = await download();

    expect(res.status).toBe(200);
    const [, params] = callsOf(/FROM forms\s+WHERE status IN/)[0];
    expect(params).toEqual(['%lenovo%', false]);
    const book = XLSX.read(res.body, { type: 'buffer' });
    expect(book.SheetNames).toEqual(['Serial Numbers', 'פרטים']);
    expect(XLSX.utils.sheet_to_json(book.Sheets['Serial Numbers'])).toEqual([
      { 'Serial Number': 'PF2ABC12', 'Machine Type': '20T6' },
      { 'Serial Number': 'PF2XYZ99', 'Machine Type': '' },
    ]);
    expect(XLSX.utils.sheet_to_json(book.Sheets['פרטים'])[1]).toMatchObject({ עובד: 'ציוד פנוי' });
  });

  it('escapes the manufacturer and can include items that have a warranty', async () => {
    await download('?manufacturer=a_b%25&all=1');
    expect(callsOf(/FROM forms\s+WHERE status IN/)[0][1]).toEqual(['%a\\_b\\%%', true]);
  });

  it('answers 404 when there is nothing to check, and 403 to viewers', async () => {
    const res = await request(app)
      .get('/api/equipment/warranty-lookup-export')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('לכל הציוד של lenovo כבר יש תאריך אחריות');
    expect((await download('', viewerToken)).status).toBe(403);
  });
});

describe('CSV warranty reports', () => {
  it('keeps CSV dates as text so their order is detected, not guessed', () => {
    const csv = Buffer.from('Serial Number,Start Date,End Date\nPF1,03/04/2021,03/14/2024\n');
    const parsed = parsePurchaseFile(csv);
    expect(parsed).toMatchObject({ dateOrder: 'mdy', dateOrderSource: 'file' });
    expect(parsed.rows[0].values).toEqual({ purchase_date: '2021-03-04', warranty_until: '2024-03-14' });
  });
});
