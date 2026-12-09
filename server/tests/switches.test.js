jest.mock('pg');

const request = require('supertest');
const { __mockQuery } = require('pg');
const app = require('../server');
const { loginAs } = require('./helpers');

const sampleSwitch = { id: 7, building: 'הנדסה', name: 'SW-1', port_count: 24 };

beforeEach(() => {
  __mockQuery.mockReset();
  __mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('switches', () => {
  it('requires authentication to list switches', async () => {
    const res = await request(app).get('/api/switches?building=הנדסה');
    expect(res.status).toBe(401);
  });

  it('lists switches filtered by building', async () => {
    const token = await loginAs(app, 'viewer');
    __mockQuery.mockResolvedValueOnce({ rows: [{ ...sampleSwitch, point_count: 2 }] });

    const res = await request(app)
      .get('/api/switches')
      .query({ building: 'הנדסה' })
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(__mockQuery.mock.calls[0][1]).toEqual(['הנדסה']);
  });

  it('rejects viewer creating a switch', async () => {
    const token = await loginAs(app, 'viewer');
    const res = await request(app)
      .post('/api/switches')
      .set('Authorization', `Bearer ${token}`)
      .send({ building: 'הנדסה', name: 'SW-1', portCount: 24 });

    expect(res.status).toBe(403);
  });

  it('rejects an invalid port count', async () => {
    const token = await loginAs(app, 'admin');
    const res = await request(app)
      .post('/api/switches')
      .set('Authorization', `Bearer ${token}`)
      .send({ building: 'הנדסה', name: 'SW-1', portCount: 0 });

    expect(res.status).toBe(400);
    expect(__mockQuery).not.toHaveBeenCalled();
  });

  it('creates a switch', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery.mockResolvedValueOnce({ rows: [{ ...sampleSwitch, point_count: 0 }] });

    const res = await request(app)
      .post('/api/switches')
      .set('Authorization', `Bearer ${token}`)
      .send({ building: ' הנדסה ', name: 'SW-1', portCount: '24', ipAddress: '10.0.0.2' });

    expect(res.status).toBe(201);
    expect(__mockQuery.mock.calls[0][1]).toEqual(['הנדסה', 'SW-1', null, '10.0.0.2', 24]);
  });
});

describe('wall points', () => {
  it('rejects a port outside the switch range', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery.mockResolvedValueOnce({ rows: [sampleSwitch] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: '250-1', portNumber: 25 });

    expect(res.status).toBe(400);
    expect(__mockQuery).toHaveBeenCalledTimes(1);
  });

  it('returns 404 for an unknown switch', async () => {
    const token = await loginAs(app, 'admin');

    const res = await request(app)
      .post('/api/switches/99/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: '250-1', portNumber: 3 });

    expect(res.status).toBe(404);
  });

  it('creates a wall point linked to a port', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery
      .mockResolvedValueOnce({ rows: [sampleSwitch] })
      .mockResolvedValueOnce({ rows: [{ id: 1, switch_id: 7, point_label: '250-1', port_number: 3 }] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: '250-1', office: '250', portNumber: '3' });

    expect(res.status).toBe(201);
    expect(__mockQuery.mock.calls[1][1]).toEqual([7, '250-1', '250', 3, null]);
  });

  it('returns 409 when the port is already used', async () => {
    const token = await loginAs(app, 'admin');
    const duplicate = Object.assign(new Error('duplicate key'), { code: '23505' });
    __mockQuery.mockResolvedValueOnce({ rows: [sampleSwitch] }).mockRejectedValueOnce(duplicate);

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: '250-2', portNumber: 3 });

    expect(res.status).toBe(409);
  });

  it('updates a wall point', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 1, switch_id: 7 }] })
      .mockResolvedValueOnce({ rows: [sampleSwitch] })
      .mockResolvedValueOnce({ rows: [{ id: 1, port_number: 5 }] });

    const res = await request(app)
      .put('/api/wall-points/1')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: '250-1', portNumber: 5, notes: 'מדפסת' });

    expect(res.status).toBe(200);
    expect(__mockQuery.mock.calls[2][1]).toEqual(['250-1', null, 5, 'מדפסת', 1]);
  });

  it('returns 404 when deleting a missing wall point', async () => {
    const token = await loginAs(app, 'admin');

    const res = await request(app)
      .delete('/api/wall-points/1')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});
