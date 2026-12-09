const express = require('express');
const client = require('../db');
const { requireAuth, requireAdmin } = require('../auth');

const router = express.Router();

const MAX_PORTS = 96;
const UNIQUE_VIOLATION = '23505';

const toPositiveInt = (value) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};

const trimOrNull = (value) => {
  const text = String(value ?? '').trim();
  return text || null;
};

const sendPortTaken = (res) =>
  res.status(409).json({ error: 'הפורט הזה כבר משויך לנקודה אחרת ב-switch' });

// ---------- Switches ----------

router.get('/switches', requireAuth, async (req, res) => {
  try {
    const building = trimOrNull(req.query.building);
    const result = await client.query(
      `SELECT s.*, COUNT(w.id)::int AS point_count
       FROM network_switches s
       LEFT JOIN wall_points w ON w.switch_id = s.id
       WHERE ($1::varchar IS NULL OR s.building = $1)
       GROUP BY s.id
       ORDER BY s.name`,
      [building]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/switches', requireAuth, requireAdmin, async (req, res) => {
  try {
    const building = trimOrNull(req.body.building);
    const name = trimOrNull(req.body.name);
    const portCount = toPositiveInt(req.body.portCount);

    if (!building || !name) {
      return res.status(400).json({ error: 'חסר שם switch או מבנה!' });
    }

    if (!portCount || portCount > MAX_PORTS) {
      return res.status(400).json({ error: `מספר פורטים חייב להיות בין 1 ל-${MAX_PORTS}` });
    }

    const result = await client.query(
      `INSERT INTO network_switches (building, name, location, ip_address, port_count)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *, 0 AS point_count`,
      [building, name, trimOrNull(req.body.location), trimOrNull(req.body.ipAddress), portCount]
    );

    res.status(201).json({ message: 'ה-switch נשמר בהצלחה!', row: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/switches/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await client.query('DELETE FROM network_switches WHERE id = $1', [
      req.params.id,
    ]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'ה-switch לא נמצא' });
    }

    res.json({ message: 'ה-switch נמחק' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Wall points ----------

const findSwitch = async (switchId) => {
  const result = await client.query('SELECT * FROM network_switches WHERE id = $1', [switchId]);
  return result.rows[0] || null;
};

const validateWallPoint = (body, networkSwitch) => {
  const pointLabel = trimOrNull(body.pointLabel);
  const portNumber = toPositiveInt(body.portNumber);

  if (!pointLabel) return { error: 'חסר מספר נקודה בקיר!' };

  if (!portNumber || portNumber > networkSwitch.port_count) {
    return { error: `מספר פורט חייב להיות בין 1 ל-${networkSwitch.port_count}` };
  }

  return {
    values: {
      pointLabel,
      portNumber,
      office: trimOrNull(body.office),
      notes: trimOrNull(body.notes),
    },
  };
};

router.get('/switches/:id/wall-points', requireAuth, async (req, res) => {
  try {
    const result = await client.query(
      'SELECT * FROM wall_points WHERE switch_id = $1 ORDER BY port_number',
      [req.params.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/switches/:id/wall-points', requireAuth, requireAdmin, async (req, res) => {
  try {
    const networkSwitch = await findSwitch(req.params.id);
    if (!networkSwitch) {
      return res.status(404).json({ error: 'ה-switch לא נמצא' });
    }

    const { error, values } = validateWallPoint(req.body, networkSwitch);
    if (error) return res.status(400).json({ error });

    const result = await client.query(
      `INSERT INTO wall_points (switch_id, point_label, office, port_number, notes)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [networkSwitch.id, values.pointLabel, values.office, values.portNumber, values.notes]
    );

    res.status(201).json({ message: 'הנקודה נשמרה בהצלחה!', row: result.rows[0] });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) return sendPortTaken(res);
    res.status(500).json({ error: err.message });
  }
});

router.put('/wall-points/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const existing = await client.query('SELECT * FROM wall_points WHERE id = $1', [
      req.params.id,
    ]);
    const point = existing.rows[0];
    if (!point) {
      return res.status(404).json({ error: 'הנקודה לא נמצאה' });
    }

    const networkSwitch = await findSwitch(point.switch_id);
    const { error, values } = validateWallPoint(req.body, networkSwitch);
    if (error) return res.status(400).json({ error });

    const result = await client.query(
      `UPDATE wall_points
       SET point_label = $1, office = $2, port_number = $3, notes = $4
       WHERE id = $5
       RETURNING *`,
      [values.pointLabel, values.office, values.portNumber, values.notes, point.id]
    );

    res.json({ message: 'הנקודה עודכנה בהצלחה!', row: result.rows[0] });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) return sendPortTaken(res);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/wall-points/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await client.query('DELETE FROM wall_points WHERE id = $1', [req.params.id]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'הנקודה לא נמצאה' });
    }

    res.json({ message: 'הנקודה נמחקה' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
