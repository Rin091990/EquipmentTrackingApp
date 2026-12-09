jest.mock('pg');

const request = require('supertest');
const { __mockQuery } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');

const SQL = {
  switches: /FROM network_switches s\s+WHERE s\.name ILIKE/,
  points: /FROM \(\s*SELECT w\.id[\s\S]*JOIN network_switches s/,
};

const routeSql = (routes) => {
  __mockQuery.mockImplementation(async (sql) => {
    const match = routes.find(([pattern]) => pattern.test(sql));
    return match ? match[1] : { rows: [], rowCount: 0 };
  });
};

const paramsOf = (pattern) => __mockQuery.mock.calls.find(([sql]) => pattern.test(sql))?.[1];

describe('GET /api/network-search', () => {
  let viewerToken;

  beforeAll(async () => {
    viewerToken = await loginAs(app, 'viewer');
  });

  beforeEach(() => {
    __mockQuery.mockReset();
    routeSql([]);
  });

  const search = (q) =>
    request(app)
      .get('/api/network-search')
      .query(q === undefined ? {} : { q })
      .set('Authorization', `Bearer ${viewerToken}`);

  it('requires authentication', async () => {
    const res = await request(app).get('/api/network-search?q=A-10');
    expect(res.status).toBe(401);
  });

  it.each([undefined, '', ' a ', 'x'.repeat(101)])('rejects the query %p', async (q) => {
    const res = await search(q);
    expect(res.status).toBe(400);
    expect(__mockQuery).not.toHaveBeenCalled();
  });

  it('returns matching switches and wall points (viewers included)', async () => {
    const point = {
      id: 7,
      switch_id: 1,
      port_number: 9,
      point_label: 'A-10',
      building: 'הנדסה',
      switch_name: 'Handasa01',
    };
    routeSql([
      [SQL.switches, { rows: [] }],
      [SQL.points, { rows: [point] }],
    ]);

    const res = await search(' A-10 ');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ switches: [], points: [point], truncated: false });
    expect(paramsOf(SQL.points)).toEqual(['%A-10%']);
  });

  it('treats % _ and backslash in the query literally', async () => {
    await search('50%_a\\b');
    expect(paramsOf(SQL.switches)[0]).toBe('%50\\%\\_a\\\\b%');
  });

  it.each([
    ['aa-bb-cc', '%aabbcc%'],
    ['AABB.CC', '%AABBCC%'],
    ['10.0', null], // fewer than 4 hex digits
    ['Handasa', null], // not MAC-like
  ])('MAC digit matching for %p', async (q, expected) => {
    await search(q);
    expect(paramsOf(SQL.switches)[1]).toBe(expected);
  });

  it('caps each list at 25 and flags truncation', async () => {
    const rows = Array.from({ length: 26 }, (_, id) => ({ id }));
    routeSql([[SQL.switches, { rows }]]);

    const res = await search('sw');

    expect(res.body.switches).toHaveLength(25);
    expect(res.body.truncated).toBe(true);
  });
});
