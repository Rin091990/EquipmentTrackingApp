jest.mock('pg');

const request = require('supertest');
const XLSX = require('xlsx');
const { __mockQuery } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');
const { buildNetworkWorkbook } = require('../networkExport');
const { parseImportFile, planImport } = require('../wallPointsImport');

const networkSwitch = { id: 1, building: 'הנדסה', name: 'Handasa01', port_count: 4 };

const laptop = {
  id: 4,
  name: 'ניר',
  email: 'nir@example.com',
  office: '250',
  category: 'computer',
  manufacturer: 'Lenovo',
  model: 'E14',
};
const phone = { ...laptop, id: 5, category: 'phone', manufacturer: 'Apple', model: 'iPhone' };
const dana = { ...laptop, id: 6, name: 'דנה', email: 'dana@example.com', model: 'T14' };
const printer = { id: 3, office: '210', type: 'printer', manufacturer: 'HP', model: 'M404' };

// A wall point as returned by POINT_SELECT.
const pointA10 = {
  id: 10,
  switch_id: 1,
  port_number: 2,
  point_label: 'A-10',
  office: '250',
  notes: null,
  employee_name: 'ניר',
  employee_email: 'nir@example.com',
  equipment_id: 4,
  accessory_id: null,
  equipment_category: 'computer',
  equipment_manufacturer: 'Lenovo',
  equipment_model: 'E14',
};

const HEADERS = ['פורט', 'סטטוס', 'נקודה בקיר', 'משרד', 'ציוד', 'עובד', 'הערות'];

const sheetBuffer = (rows, { sheetName = 'Handasa01', switchName = 'Handasa01' } = {}) => {
  const workbook = XLSX.utils.book_new();
  const aoa = [...(switchName ? [['Switch', switchName], []] : []), HEADERS, ...rows];
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(aoa), sheetName);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
};

const plan = (rows, overrides = {}) => {
  const parsed = parseImportFile(sheetBuffer(rows), networkSwitch);
  return planImport({
    rows: parsed.rows,
    columns: parsed.columns,
    networkSwitch,
    existingPoints: [pointA10],
    equipment: [laptop, phone, dana],
    accessories: [printer],
    linkedPoints: [pointA10],
    ...overrides,
  });
};

describe('parseImportFile', () => {
  it('reads the export of the same switch back without changes', () => {
    const exported = buildNetworkWorkbook({
      switches: [networkSwitch],
      points: [pointA10],
      withSummary: false,
      exportedAt: '9.12.2026',
    });
    const parsed = parseImportFile(exported, networkSwitch);
    expect(parsed.sheetName).toBe('Handasa01');
    expect(parsed.rows).toEqual([
      expect.objectContaining({ portText: '2', label: 'A-10', device: 'מחשב Lenovo E14' }),
    ]);

    const result = planImport({
      rows: parsed.rows,
      columns: parsed.columns,
      networkSwitch,
      existingPoints: [pointA10],
      equipment: [laptop],
      accessories: [],
      linkedPoints: [pointA10],
    });
    expect(result.summary).toEqual({ create: 0, update: 0, unchanged: 1, error: 0 });
  });

  it('picks the sheet named after the switch in a building export', () => {
    const exported = buildNetworkWorkbook({
      switches: [{ ...networkSwitch, id: 2, name: 'Other' }, networkSwitch],
      points: [pointA10],
      withSummary: true,
      exportedAt: '',
    });
    expect(parseImportFile(exported, networkSwitch).sheetName).toBe('Handasa01');
  });

  it.each([
    [Buffer.from('not excel at all'), 'טבלה'],
    [sheetBuffer([[1, '', 'A-1']], { switchName: 'Handasa02' }), 'Handasa02'],
  ])('rejects a file that does not fit the switch', (buffer, message) => {
    expect(parseImportFile(buffer, networkSwitch).error).toContain(message);
  });

  it('skips free ports and finds the header below a details block', () => {
    const parsed = parseImportFile(
      sheetBuffer([
        [1, 'פנוי', '', '', '', '', ''],
        [3, 'משויך', 'A-3', '210', '', '', ''],
      ]),
      networkSwitch
    );
    expect(parsed.rows).toEqual([expect.objectContaining({ rowNumber: 5, label: 'A-3' })]);
  });
});

describe('planImport', () => {
  it('creates, updates and keeps rows by port', () => {
    const { items, summary } = plan([
      [1, '', 'A-1', '210', 'מדפסת HP M404', '', 'ליד הדלת'],
      [2, '', 'A-10', '250', 'מחשב Lenovo E14', 'ניר', 'שונה'],
    ]);

    expect(summary).toEqual({ create: 1, update: 1, unchanged: 0, error: 0 });
    expect(items[0].values).toMatchObject({ accessoryId: 3, equipmentId: null, office: '210' });
    expect(items[1].changes).toEqual([
      { field: 'notes', label: 'הערות', old: null, new: 'שונה' },
    ]);
  });

  it('takes the employee from linked equipment and matches device labels loosely', () => {
    const { items } = plan([[3, '', 'A-3', '250', '  פלאפון   apple IPHONE ', 'מישהו אחר', '']]);
    expect(items[0].values).toMatchObject({
      equipmentId: 5,
      employeeName: 'ניר',
      employeeEmail: 'nir@example.com',
    });
  });

  it('resolves an employee by name within the office', () => {
    const { items } = plan([[3, '', 'A-3', '250', '', 'דנה', '']]);
    expect(items[0].values).toMatchObject({ employeeName: 'דנה', employeeEmail: 'dana@example.com' });
  });

  it.each([
    [[[9, '', 'A-9', '', '', '', '']], 'בין 1 ל-4'],
    [[[1, '', '', '250', '', '', 'הערה']], 'חסר מספר נקודה'],
    [[[1, '', 'A-1', '', 'מחשב Lenovo E14', '', '']], 'צריך להזין משרד'],
    [[[1, '', 'A-1', '210', 'מחשב Lenovo E14', '', '']], 'לא נמצא במשרד 210'],
    [[[1, '', 'A-1', '210', '', 'ניר', '']], 'העובד ניר לא רשום במשרד 210'],
    [[[1, '', 'A-1', '250', 'מחשב Lenovo E14', '', '']], 'כבר מקושר לנקודה A-10'],
  ])('reports row errors %#', (rows, message) => {
    const { items } = plan(rows);
    expect(items[0]).toMatchObject({ action: 'error' });
    expect(items[0].error).toContain(message);
  });

  it('rejects a port or device that appears twice in the file', () => {
    const { items } = plan([
      [1, '', 'A-1', '250', 'פלאפון Apple iPhone', '', ''],
      [1, '', 'A-2', '', '', '', ''],
      [3, '', 'A-3', '250', 'פלאפון Apple iPhone', '', ''],
    ]);
    expect(items.map((item) => item.action)).toEqual(['create', 'error', 'error']);
    expect(items[2].error).toContain('לפורט 1');
  });

  it('allows moving a device between points of the switch in one file', () => {
    const { items, summary } = plan([
      [2, '', 'A-10', '250', '', '', ''],
      [3, '', 'A-3', '250', 'מחשב Lenovo E14', '', ''],
    ]);
    expect(summary.error).toBe(0);
    expect(items[0]).toMatchObject({ action: 'update', deviceChanged: true });
    expect(items[1].values.equipmentId).toBe(4);
  });

  it('keeps values of columns that are missing from the sheet', () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([['פורט', 'נקודה בקיר'], [2, 'A-10b']]),
      'Sheet1'
    );
    const parsed = parseImportFile(
      XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }),
      networkSwitch
    );
    const { items } = planImport({
      rows: parsed.rows,
      columns: parsed.columns,
      networkSwitch,
      existingPoints: [pointA10],
      equipment: [laptop],
      accessories: [],
      linkedPoints: [pointA10],
    });
    expect(items[0].values).toMatchObject({ pointLabel: 'A-10b', office: '250', equipmentId: 4 });
    expect(items[0].changes.map((change) => change.field)).toEqual(['point_label']);
  });
});

describe('POST /api/switches/:id/wall-points/import', () => {
  let adminToken;
  let viewerToken;

  const SQL = {
    switchById: /FROM network_switches WHERE id = \$1/,
    switchPoints: /FROM wall_points w[\s\S]*WHERE w\.switch_id = \$1/,
    equipment: /FROM forms WHERE TRIM\(building\)/,
    accessories: /FROM office_accessories WHERE TRIM\(building\)/,
    linked: /WHERE equipment_id IS NOT NULL OR accessory_id IS NOT NULL/,
    pointById: /FROM wall_points w[\s\S]*WHERE w\.id = \$1/,
    insertPoint: /INSERT INTO wall_points/,
    updatePoint: /UPDATE wall_points\s+SET point_label/,
    insertHistory: /INSERT INTO network_history/,
  };

  const routeSql = (routes) => {
    __mockQuery.mockImplementation(async (sql) => {
      const match = routes.find(([pattern]) => pattern.test(sql));
      return match ? match[1] : { rows: [], rowCount: 0 };
    });
  };

  const callsOf = (pattern) => __mockQuery.mock.calls.filter(([sql]) => pattern.test(sql));

  const baseRoutes = [
    [SQL.switchById, { rows: [networkSwitch] }],
    [SQL.switchPoints, { rows: [pointA10] }],
    [SQL.equipment, { rows: [laptop, dana] }],
    [SQL.accessories, { rows: [printer] }],
    [SQL.linked, { rows: [pointA10] }],
    [SQL.pointById, { rows: [pointA10] }],
    [SQL.insertPoint, { rows: [{ id: 11 }] }],
  ];

  beforeAll(async () => {
    adminToken = await loginAs(app, 'admin');
    viewerToken = await loginAs(app, 'viewer');
  });

  beforeEach(() => {
    __mockQuery.mockReset();
    routeSql(baseRoutes);
  });

  const upload = (buffer, { apply = false, token = adminToken } = {}) =>
    request(app)
      .post(`/api/switches/1/wall-points/import${apply ? '?apply=true' : ''}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/octet-stream')
      .send(buffer);

  const validFile = () =>
    sheetBuffer([
      [1, '', 'A-1', '210', 'מדפסת HP M404', '', ''],
      [2, '', 'A-10', '250', 'מחשב Lenovo E14', 'ניר', 'שונה'],
    ]);

  it('is admin only', async () => {
    const res = await upload(validFile(), { token: viewerToken });
    expect(res.status).toBe(403);
  });

  it('rejects an empty upload', async () => {
    const res = await upload(Buffer.alloc(0));
    expect(res.status).toBe(400);
  });

  it('returns 404 for an unknown switch', async () => {
    routeSql([]);
    const res = await upload(validFile());
    expect(res.status).toBe(404);
  });

  it('previews without writing anything', async () => {
    const res = await upload(validFile());

    expect(res.status).toBe(200);
    expect(res.body.summary).toEqual({ create: 1, update: 1, unchanged: 0, error: 0 });
    expect(res.body.rows[0]).toMatchObject({ port: 1, label: 'A-1', action: 'create' });
    expect(callsOf(/BEGIN|INSERT|UPDATE/)).toHaveLength(0);
  });

  it('applies all rows in one transaction with history', async () => {
    routeSql([[SQL.pointById, { rows: [{ ...pointA10, notes: 'שונה' }] }], ...baseRoutes]);
    const res = await upload(validFile(), { apply: true });

    expect(res.status).toBe(200);
    expect(res.body.points).toEqual([pointA10]);
    expect(callsOf(/^BEGIN$/)).toHaveLength(1);
    expect(callsOf(/^COMMIT$/)).toHaveLength(1);
    expect(callsOf(SQL.insertPoint)[0][1]).toEqual([1, 'A-1', '210', 1, null, null, null, null, 3]);
    expect(callsOf(SQL.updatePoint)[0][1]).toEqual([
      'A-10', '250', 'שונה', 'ניר', 'nir@example.com', 4, null, 10,
    ]);
    expect(callsOf(SQL.insertHistory)).toHaveLength(2);
  });

  it('refuses to apply when any row has an error', async () => {
    const res = await upload(sheetBuffer([[1, '', 'A-1', '210', 'לא קיים', '', '']]), {
      apply: true,
    });

    expect(res.status).toBe(400);
    expect(res.body.summary.error).toBe(1);
    expect(callsOf(/^BEGIN$/)).toHaveLength(0);
  });
});
