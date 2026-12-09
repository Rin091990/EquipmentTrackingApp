jest.mock('pg');

const request = require('supertest');
const XLSX = require('xlsx');
const { __mockQuery } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');
const { buildNetworkWorkbook, uniqueSheetName } = require('../networkExport');

const SQL = {
  switches: /FROM network_switches\s+WHERE building = \$1/,
  points: /WHERE w\.switch_id = ANY/,
};

const routeSql = (routes) => {
  __mockQuery.mockImplementation(async (sql) => {
    const match = routes.find(([pattern]) => pattern.test(sql));
    return match ? match[1] : { rows: [], rowCount: 0 };
  });
};

const paramsOf = (pattern) => __mockQuery.mock.calls.find(([sql]) => pattern.test(sql))?.[1];

const readWorkbook = (buffer) => XLSX.read(buffer, { type: 'buffer' });
const sheetRows = (workbook, name) =>
  XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '' });

// Collects a binary response body into a Buffer.
const binaryParser = (res, callback) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

const switchA = {
  id: 1,
  building: 'הנדסה',
  name: 'Handasa01',
  manufacturer: 'Cisco',
  ip_address: '10.0.0.4',
  mac_address: 'AA:BB:CC:DD:EE:FF',
  poe_ports: 24,
  port_count: 4,
  location: 'ארון קומה 2',
};
const switchB = { ...switchA, id: 2, name: 'Handasa02', port_count: 2, poe_ports: null };

const points = [
  {
    switch_id: 1,
    port_number: 2,
    point_label: 'A-10',
    office: '250',
    notes: 'מחשב',
    employee_name: 'ניר',
    equipment_id: 4,
    equipment_category: 'computer',
    equipment_manufacturer: 'Lenovo',
    equipment_model: 'E14',
  },
  {
    switch_id: 2,
    port_number: 1,
    point_label: 'B-1',
    office: '210',
    accessory_id: 3,
    accessory_type: 'printer',
    accessory_manufacturer: 'HP',
    accessory_model: 'M404',
  },
];

describe('buildNetworkWorkbook', () => {
  const build = (overrides) =>
    readWorkbook(
      buildNetworkWorkbook({
        switches: [switchA, switchB],
        points,
        withSummary: true,
        exportedAt: '9.12.2026',
        ...overrides,
      })
    );

  it('adds a summary sheet and one sheet per switch, right-to-left', () => {
    const workbook = build();

    expect(workbook.SheetNames).toEqual(['סיכום', 'Handasa01', 'Handasa02']);
    expect(workbook.Workbook.Views[0].RTL).toBe(true);
    expect(sheetRows(workbook, 'סיכום')).toEqual([
      ['Switch', 'חברה', 'כתובת IP', 'כתובת MAC', 'POE', 'מיקום', 'פורטים בשימוש', 'סה"כ פורטים'],
      ['Handasa01', 'Cisco', '10.0.0.4', 'AA:BB:CC:DD:EE:FF', 24, 'ארון קומה 2', 1, 4],
      ['Handasa02', 'Cisco', '10.0.0.4', 'AA:BB:CC:DD:EE:FF', '', 'ארון קומה 2', 1, 2],
    ]);
  });

  it('lists every port of a switch, marking free ports', () => {
    const rows = sheetRows(build(), 'Handasa01');
    const headerIndex = rows.findIndex((row) => row[0] === 'פורט');

    expect(rows[0]).toEqual(['Switch', 'Handasa01', '', '', '', '', '']);
    expect(rows).toContainEqual(['POE', '24 פורטים', '', '', '', '', '']);
    expect(rows).toContainEqual(['פורטים בשימוש', '1 / 4', '', '', '', '', '']);
    expect(rows.slice(headerIndex)).toEqual([
      ['פורט', 'סטטוס', 'נקודה בקיר', 'משרד', 'ציוד', 'עובד', 'הערות'],
      [1, 'פנוי', '', '', '', '', ''],
      [2, 'משויך', 'A-10', '250', 'מחשב Lenovo E14', 'ניר', 'מחשב'],
      [3, 'פנוי', '', '', '', '', ''],
      [4, 'פנוי', '', '', '', '', ''],
    ]);
  });

  it('labels accessories on ports', () => {
    const rows = sheetRows(build(), 'Handasa02');
    expect(rows).toContainEqual([1, 'משויך', 'B-1', '210', 'מדפסת HP M404', '', '']);
  });

  it('omits the summary for a single-switch export', () => {
    const workbook = build({ switches: [switchA], withSummary: false });
    expect(workbook.SheetNames).toEqual(['Handasa01']);
  });
});

describe('uniqueSheetName', () => {
  it('strips invalid characters, truncates to 31 chars and de-duplicates', () => {
    const used = new Set();
    expect(uniqueSheetName('SW/1:[core]', used)).toBe('SW-1--core-');
    expect(uniqueSheetName('x'.repeat(40), used)).toHaveLength(31);
    expect(uniqueSheetName('SW-1--core-', used)).toBe('SW-1--core- (2)');
    expect(uniqueSheetName('sw-1--CORE-', used)).toBe('sw-1--CORE- (3)');
    expect(uniqueSheetName('', used)).toBe('Switch');
  });
});

describe('GET /api/network-export', () => {
  let viewerToken;

  beforeAll(async () => {
    viewerToken = await loginAs(app, 'viewer');
  });

  beforeEach(() => {
    __mockQuery.mockReset();
    routeSql([]);
  });

  const get = (query) =>
    request(app)
      .get('/api/network-export')
      .query(query)
      .set('Authorization', `Bearer ${viewerToken}`)
      .buffer(true)
      .parse(binaryParser);

  it('requires authentication', async () => {
    const res = await request(app).get('/api/network-export?building=הנדסה');
    expect(res.status).toBe(401);
  });

  it.each([
    [{}, 'missing building'],
    [{ building: 'הנדסה', switchId: 'abc' }, 'invalid switch id'],
  ])('rejects %o (%s)', async (query) => {
    const res = await get(query);
    expect(res.status).toBe(400);
    expect(__mockQuery).not.toHaveBeenCalled();
  });

  it('returns 404 when the building has no switches', async () => {
    const res = await get({ building: 'הנדסה' });
    expect(res.status).toBe(404);
  });

  it('exports a whole building with a summary sheet', async () => {
    routeSql([
      [SQL.switches, { rows: [switchA, switchB] }],
      [SQL.points, { rows: points }],
    ]);

    const res = await get({ building: 'הנדסה' });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toContain(
      encodeURIComponent('network-הנדסה-')
    );
    expect(paramsOf(SQL.switches)).toEqual(['הנדסה', null]);
    expect(paramsOf(SQL.points)).toEqual([[1, 2]]);
    expect(readWorkbook(res.body).SheetNames).toEqual(['סיכום', 'Handasa01', 'Handasa02']);
  });

  it('exports a single switch, scoped to its building', async () => {
    routeSql([
      [SQL.switches, { rows: [switchA] }],
      [SQL.points, { rows: [points[0]] }],
    ]);

    const res = await get({ building: 'הנדסה', switchId: '1' });

    expect(res.status).toBe(200);
    expect(paramsOf(SQL.switches)).toEqual(['הנדסה', 1]);
    expect(res.headers['content-disposition']).toContain('network-Handasa01-');
    expect(readWorkbook(res.body).SheetNames).toEqual(['Handasa01']);
  });
});
