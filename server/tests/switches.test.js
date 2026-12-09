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
      .send({ building: 'הנדסה', manufacturer: 'Cisco', name: 'SW-1', portCount: 24 });

    expect(res.status).toBe(403);
  });

  it('rejects an invalid port count', async () => {
    const token = await loginAs(app, 'admin');
    const res = await request(app)
      .post('/api/switches')
      .set('Authorization', `Bearer ${token}`)
      .send({ building: 'הנדסה', manufacturer: 'Cisco', name: 'SW-1', portCount: 0 });

    expect(res.status).toBe(400);
    expect(__mockQuery).not.toHaveBeenCalled();
  });

  it('requires a manufacturer', async () => {
    const token = await loginAs(app, 'admin');
    const res = await request(app)
      .post('/api/switches')
      .set('Authorization', `Bearer ${token}`)
      .send({ building: 'הנדסה', name: 'SW-1', portCount: 24 });

    expect(res.status).toBe(400);
  });

  it('creates a switch and normalizes the MAC address', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery.mockResolvedValueOnce({ rows: [{ ...sampleSwitch, point_count: 0 }] });

    const res = await request(app)
      .post('/api/switches')
      .set('Authorization', `Bearer ${token}`)
      .send({
        building: ' הנדסה ',
        manufacturer: 'Cisco',
        name: 'SW-1',
        macAddress: 'aabb.ccdd.eeff',
        ipAddress: '10.0.0.2',
        poePorts: '24',
        portCount: '48',
        location: ' ארון תקשורת קומה 2 ',
      });

    expect(res.status).toBe(201);
    expect(__mockQuery.mock.calls[0][1]).toEqual([
      'הנדסה',
      'Cisco',
      'SW-1',
      'AA:BB:CC:DD:EE:FF',
      '10.0.0.2',
      24,
      48,
      'ארון תקשורת קומה 2',
    ]);
  });

  it('allows a switch without POE', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery.mockResolvedValueOnce({ rows: [sampleSwitch] });

    const res = await request(app)
      .post('/api/switches')
      .set('Authorization', `Bearer ${token}`)
      .send({ building: 'הנדסה', manufacturer: 'HP', name: 'SW-2', poePorts: '', portCount: 24 });

    expect(res.status).toBe(201);
    expect(__mockQuery.mock.calls[0][1][5]).toBeNull();
  });

  it.each([
    [{ macAddress: 'not-a-mac' }, 'invalid MAC'],
    [{ poePorts: 16 }, 'POE not in 12/24/48'],
    [{ poePorts: 48, portCount: 24 }, 'more POE ports than ports'],
  ])('rejects %o (%s)', async (overrides) => {
    const token = await loginAs(app, 'admin');
    const res = await request(app)
      .post('/api/switches')
      .set('Authorization', `Bearer ${token}`)
      .send({ building: 'הנדסה', manufacturer: 'Cisco', name: 'SW-1', portCount: 24, ...overrides });

    expect(res.status).toBe(400);
    expect(__mockQuery).not.toHaveBeenCalled();
  });
});

describe('PUT /api/switches/:id', () => {
  const validUpdate = {
    manufacturer: 'Cisco',
    name: 'Handasa01',
    macAddress: 'aa-bb-cc-dd-ee-ff',
    ipAddress: '10.0.0.4',
    poePorts: '24',
    portCount: '24',
  };

  it('rejects viewer role', async () => {
    const token = await loginAs(app, 'viewer');
    const res = await request(app)
      .put('/api/switches/7')
      .set('Authorization', `Bearer ${token}`)
      .send(validUpdate);

    expect(res.status).toBe(403);
  });

  it('validates fields before touching the database', async () => {
    const token = await loginAs(app, 'admin');
    const res = await request(app)
      .put('/api/switches/7')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...validUpdate, manufacturer: '' });

    expect(res.status).toBe(400);
    expect(__mockQuery).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown switch', async () => {
    const token = await loginAs(app, 'admin');
    const res = await request(app)
      .put('/api/switches/99')
      .set('Authorization', `Bearer ${token}`)
      .send(validUpdate);

    expect(res.status).toBe(404);
  });

  it('refuses to shrink below a port that has a wall point', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, point_count: 4, max_port: 14 }] });

    const res = await request(app)
      .put('/api/switches/7')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...validUpdate, poePorts: '12', portCount: '12' });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('14');
    expect(__mockQuery).toHaveBeenCalledTimes(1);
  });

  it('updates the switch and keeps the point count', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 7, point_count: 4, max_port: 14 }] })
      .mockResolvedValueOnce({ rows: [{ id: 7, name: 'Handasa01', port_count: 24 }] });

    const res = await request(app)
      .put('/api/switches/7')
      .set('Authorization', `Bearer ${token}`)
      .send(validUpdate);

    expect(res.status).toBe(200);
    expect(res.body.row.point_count).toBe(4);
    expect(__mockQuery.mock.calls[1][1]).toEqual([
      'Cisco', 'Handasa01', 'AA:BB:CC:DD:EE:FF', '10.0.0.4', 24, 24, null, 7,
    ]);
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
    expect(__mockQuery.mock.calls[1][1]).toEqual([
      7, '250-1', '250', 3, null, null, null, null, null,
    ]);
    // The saved point is re-read with its device details.
    expect(__mockQuery.mock.calls[2][1]).toEqual([1]);
  });

  it('returns 409 when the port is already used', async () => {
    const token = await loginAs(app, 'admin');
    const duplicate = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'wall_points_switch_port_unique',
    });
    __mockQuery.mockResolvedValueOnce({ rows: [sampleSwitch] }).mockRejectedValueOnce(duplicate);

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: '250-2', portNumber: 3 });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('פורט');
  });

  it('returns 409 when the device is already on another point', async () => {
    const token = await loginAs(app, 'admin');
    const duplicate = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'wall_points_equipment_id_unique',
    });
    __mockQuery
      .mockResolvedValueOnce({ rows: [sampleSwitch] })
      .mockResolvedValueOnce({ rows: [{ id: 4, name: 'ניר', email: null }] })
      .mockRejectedValueOnce(duplicate);

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: 'A-11', office: '250', portNumber: 4, equipmentId: 4 });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('ציוד');
  });

  it('links equipment and takes the employee from it', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery
      .mockResolvedValueOnce({ rows: [sampleSwitch] })
      .mockResolvedValueOnce({ rows: [{ id: 4, name: 'ניר בן יעקב', email: 'nir@example.com' }] })
      .mockResolvedValueOnce({ rows: [{ id: 9 }] })
      .mockResolvedValueOnce({ rows: [{ id: 9, equipment_id: 4 }] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({
        pointLabel: 'A-10',
        office: '250',
        portNumber: 9,
        equipmentId: '4',
        employeeName: 'someone else',
      });

    expect(res.status).toBe(201);
    expect(__mockQuery.mock.calls[1][1]).toEqual([4, 'הנדסה', '250']);
    expect(__mockQuery.mock.calls[2][1]).toEqual([
      7, 'A-10', '250', 9, null, 'ניר בן יעקב', 'nir@example.com', 4, null,
    ]);
    expect(res.body.row).toEqual({ id: 9, equipment_id: 4 });
  });

  it('rejects equipment from another office', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery.mockResolvedValueOnce({ rows: [sampleSwitch] }).mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: 'A-24', office: '210', portNumber: 1, equipmentId: 4 });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('210');
    expect(__mockQuery).toHaveBeenCalledTimes(2);
  });

  it('links an accessory from the same office', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery
      .mockResolvedValueOnce({ rows: [sampleSwitch] })
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: 10 }] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: 'A-12', office: '250', portNumber: 12, accessoryId: 3 });

    expect(res.status).toBe(201);
    expect(__mockQuery.mock.calls[1][1]).toEqual([3, 'הנדסה', '250']);
    expect(__mockQuery.mock.calls[2][1].slice(7)).toEqual([null, 3]);
  });

  it.each([
    [{ equipmentId: 4, accessoryId: 3, office: '250' }, 'both device types'],
    [{ equipmentId: 4 }, 'device without office'],
    [{ equipmentId: 'abc', office: '250' }, 'invalid id'],
  ])('rejects %o (%s)', async (overrides) => {
    const token = await loginAs(app, 'admin');
    __mockQuery.mockResolvedValueOnce({ rows: [sampleSwitch] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: 'A-12', portNumber: 12, ...overrides });

    expect(res.status).toBe(400);
    expect(__mockQuery).toHaveBeenCalledTimes(1);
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
    expect(__mockQuery.mock.calls[2][1]).toEqual([
      '250-1', null, 5, 'מדפסת', null, null, null, null, 1,
    ]);
  });

  it('links a wall point to an employee from the same office', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery
      .mockResolvedValueOnce({ rows: [sampleSwitch] })
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: 2 }] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({
        pointLabel: 'A-10',
        office: '250',
        portNumber: 9,
        employeeName: ' ניר ',
        employeeEmail: 'nir@example.com',
      });

    expect(res.status).toBe(201);
    expect(__mockQuery.mock.calls[1][1]).toEqual(['הנדסה', '250', 'ניר', 'nir@example.com']);
    expect(__mockQuery.mock.calls[2][1]).toEqual([
      7, 'A-10', '250', 9, null, 'ניר', 'nir@example.com', null, null,
    ]);
  });

  it('rejects an employee who is not registered in the point office', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery.mockResolvedValueOnce({ rows: [sampleSwitch] }).mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({
        pointLabel: 'A-24',
        office: '210',
        portNumber: 1,
        employeeName: 'ניר',
        employeeEmail: 'nir@example.com',
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('210');
    expect(__mockQuery).toHaveBeenCalledTimes(2);
  });

  it('rejects an employee when no office is given', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery.mockResolvedValueOnce({ rows: [sampleSwitch] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: 'A-10', portNumber: 9, employeeName: 'ניר', employeeEmail: 'n@x.com' });

    expect(res.status).toBe(400);
    expect(__mockQuery).toHaveBeenCalledTimes(1);
  });

  it('ignores an employee email without a name', async () => {
    const token = await loginAs(app, 'admin');
    __mockQuery
      .mockResolvedValueOnce({ rows: [sampleSwitch] })
      .mockResolvedValueOnce({ rows: [{ id: 3 }] });

    const res = await request(app)
      .post('/api/switches/7/wall-points')
      .set('Authorization', `Bearer ${token}`)
      .send({ pointLabel: 'A-11', portNumber: 10, employeeName: '', employeeEmail: 'x@y.com' });

    expect(res.status).toBe(201);
    expect(__mockQuery.mock.calls[1][1].slice(5)).toEqual([null, null, null, null]);
  });

  it('returns 404 when deleting a missing wall point', async () => {
    const token = await loginAs(app, 'admin');

    const res = await request(app)
      .delete('/api/wall-points/1')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('GET /api/equipment/:id/wall-points', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/equipment/5/wall-points');
    expect(res.status).toBe(401);
  });

  it('returns the wall points linked to the equipment', async () => {
    const token = await loginAs(app, 'viewer');
    const linked = { id: 2, point_label: 'A-10', port_number: 9, switch_name: 'Handasa01' };
    __mockQuery.mockResolvedValueOnce({ rows: [linked] });

    const res = await request(app)
      .get('/api/equipment/5/wall-points')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([linked]);
    expect(__mockQuery.mock.calls[0][1]).toEqual(['5']);
  });
});
