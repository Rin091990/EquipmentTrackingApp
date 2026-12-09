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

const POE_OPTIONS = [12, 24, 48];

// Accepts AA:BB:CC:DD:EE:FF, AA-BB-..., AABB.CCDD.EEFF or plain hex; returns AA:BB:CC:DD:EE:FF.
const normalizeMac = (value) => {
  const hex = String(value ?? '').replace(/[\s:.-]/g, '').toUpperCase();
  if (!/^[0-9A-F]{12}$/.test(hex)) return null;
  return hex.match(/.{2}/g).join(':');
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

// Shared validation for creating and editing a switch.
const validateSwitch = (body) => {
  const manufacturer = trimOrNull(body.manufacturer);
  const name = trimOrNull(body.name);
  const portCount = toPositiveInt(body.portCount);
  const rawMac = trimOrNull(body.macAddress);
  const macAddress = rawMac ? normalizeMac(rawMac) : null;
  const hasPoe = Boolean(trimOrNull(body.poePorts));
  const poePorts = hasPoe ? toPositiveInt(body.poePorts) : null;

  if (!name || !manufacturer) {
    return { error: 'חסרים חברה או שם switch!' };
  }

  if (!portCount || portCount > MAX_PORTS) {
    return { error: `מספר פורטים חייב להיות בין 1 ל-${MAX_PORTS}` };
  }

  if (rawMac && !macAddress) {
    return { error: 'כתובת MAC לא תקינה (לדוגמה AA:BB:CC:DD:EE:FF)' };
  }

  if (hasPoe && !POE_OPTIONS.includes(poePorts)) {
    return { error: 'POE חייב להיות 12, 24 או 48' };
  }

  if (poePorts && poePorts > portCount) {
    return { error: 'מספר פורטי POE לא יכול לעלות על מספר הפורטים' };
  }

  return {
    values: {
      manufacturer,
      name,
      macAddress,
      ipAddress: trimOrNull(body.ipAddress),
      poePorts,
      portCount,
      location: trimOrNull(body.location),
    },
  };
};

router.post('/switches', requireAuth, requireAdmin, async (req, res) => {
  try {
    const building = trimOrNull(req.body.building);
    if (!building) {
      return res.status(400).json({ error: 'חסר מבנה!' });
    }

    const { error, values } = validateSwitch(req.body);
    if (error) return res.status(400).json({ error });

    const result = await client.query(
      `INSERT INTO network_switches
        (building, manufacturer, name, mac_address, ip_address, poe_ports, port_count, location)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *, 0 AS point_count`,
      [
        building,
        values.manufacturer,
        values.name,
        values.macAddress,
        values.ipAddress,
        values.poePorts,
        values.portCount,
        values.location,
      ]
    );

    res.status(201).json({ message: 'ה-switch נשמר בהצלחה!', row: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/switches/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { error, values } = validateSwitch(req.body);
    if (error) return res.status(400).json({ error });

    const usage = await client.query(
      `SELECT s.id, COUNT(w.id)::int AS point_count, COALESCE(MAX(w.port_number), 0) AS max_port
       FROM network_switches s
       LEFT JOIN wall_points w ON w.switch_id = s.id
       WHERE s.id = $1
       GROUP BY s.id`,
      [req.params.id]
    );
    const current = usage.rows[0];
    if (!current) {
      return res.status(404).json({ error: 'ה-switch לא נמצא' });
    }

    if (values.portCount < current.max_port) {
      return res.status(400).json({
        error: `פורט ${current.max_port} משויך לנקודה, אי אפשר להקטין את מספר הפורטים מתחת ל-${current.max_port}`,
      });
    }

    const result = await client.query(
      `UPDATE network_switches
       SET manufacturer = $1, name = $2, mac_address = $3, ip_address = $4,
           poe_ports = $5, port_count = $6, location = $7
       WHERE id = $8
       RETURNING *`,
      [
        values.manufacturer,
        values.name,
        values.macAddress,
        values.ipAddress,
        values.poePorts,
        values.portCount,
        values.location,
        current.id,
      ]
    );

    res.json({
      message: 'ה-switch עודכן בהצלחה!',
      row: { ...result.rows[0], point_count: current.point_count },
    });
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

// A wall point with its linked device. When the point is linked to an equipment record,
// the employee always comes from that record so it stays in sync with equipment edits.
const POINT_SELECT = `
  SELECT w.id, w.switch_id, w.point_label, w.office, w.port_number, w.notes, w.created_at,
         w.equipment_id, w.accessory_id,
         CASE WHEN f.id IS NOT NULL THEN NULLIF(TRIM(f.name), '') ELSE w.employee_name END
           AS employee_name,
         CASE WHEN f.id IS NOT NULL THEN NULLIF(TRIM(f.email), '') ELSE w.employee_email END
           AS employee_email,
         f.category AS equipment_category, f.manufacturer AS equipment_manufacturer,
         f.model AS equipment_model,
         a.type AS accessory_type, a.manufacturer AS accessory_manufacturer,
         a.model AS accessory_model, a.size AS accessory_size
  FROM wall_points w
  LEFT JOIN forms f ON f.id = w.equipment_id
  LEFT JOIN office_accessories a ON a.id = w.accessory_id`;

const selectPoint = async (pointId) => {
  const result = await client.query(`${POINT_SELECT} WHERE w.id = $1`, [pointId]);
  return result.rows[0];
};

// The employee must have equipment registered in the same building and office as the point.
const employeeInOffice = async (building, office, name, email) => {
  const result = await client.query(
    `SELECT 1 FROM forms
     WHERE TRIM(building) = $1
       AND TRIM(office) = $2
       AND TRIM(name) = $3
       AND COALESCE(TRIM(email), '') = COALESCE($4, '')
     LIMIT 1`,
    [building, office, name, email]
  );
  return result.rows.length > 0;
};

const findEquipmentInOffice = async (id, building, office) => {
  const result = await client.query(
    `SELECT id, NULLIF(TRIM(name), '') AS name, NULLIF(TRIM(email), '') AS email
     FROM forms
     WHERE id = $1 AND TRIM(building) = $2 AND TRIM(office) = $3`,
    [id, building, office]
  );
  return result.rows[0] || null;
};

const accessoryInOffice = async (id, building, office) => {
  const result = await client.query(
    `SELECT 1 FROM office_accessories
     WHERE id = $1 AND TRIM(building) = $2 AND TRIM(office) = $3`,
    [id, building, office]
  );
  return result.rows.length > 0;
};

const validateWallPoint = async (body, networkSwitch) => {
  const pointLabel = trimOrNull(body.pointLabel);
  const portNumber = toPositiveInt(body.portNumber);
  const office = trimOrNull(body.office);
  const equipmentId = trimOrNull(body.equipmentId) ? toPositiveInt(body.equipmentId) : null;
  const accessoryId = trimOrNull(body.accessoryId) ? toPositiveInt(body.accessoryId) : null;
  let employeeName = trimOrNull(body.employeeName);
  let employeeEmail = employeeName ? trimOrNull(body.employeeEmail) : null;

  if (!pointLabel) return { error: 'חסר מספר נקודה בקיר!' };

  if (!portNumber || portNumber > networkSwitch.port_count) {
    return { error: `מספר פורט חייב להיות בין 1 ל-${networkSwitch.port_count}` };
  }

  if (
    (trimOrNull(body.equipmentId) && !equipmentId) ||
    (trimOrNull(body.accessoryId) && !accessoryId)
  ) {
    return { error: 'מזהה ציוד לא תקין' };
  }

  if (equipmentId && accessoryId) {
    return { error: 'אפשר לקשר לנקודה פריט ציוד אחד בלבד' };
  }

  if ((equipmentId || accessoryId || employeeName) && !office) {
    return { error: 'כדי לקשר ציוד או עובד צריך להזין משרד' };
  }

  if (equipmentId) {
    const equipment = await findEquipmentInOffice(equipmentId, networkSwitch.building, office);
    if (!equipment) return { error: `פריט הציוד לא רשום במשרד ${office}` };
    // The equipment's owner is the employee on this point.
    employeeName = equipment.name;
    employeeEmail = equipment.name ? equipment.email : null;
  } else if (
    employeeName &&
    !(await employeeInOffice(networkSwitch.building, office, employeeName, employeeEmail))
  ) {
    return { error: `העובד ${employeeName} לא רשום במשרד ${office}` };
  }

  if (accessoryId && !(await accessoryInOffice(accessoryId, networkSwitch.building, office))) {
    return { error: `הציוד הנלווה לא רשום במשרד ${office}` };
  }

  return {
    values: {
      pointLabel,
      portNumber,
      office,
      notes: trimOrNull(body.notes),
      employeeName,
      employeeEmail,
      equipmentId,
      accessoryId,
    },
  };
};

const sendUniqueViolation = (res, err) => {
  if (err.constraint === 'wall_points_switch_port_unique') return sendPortTaken(res);
  return res.status(409).json({ error: 'פריט הציוד הזה כבר מקושר לנקודה אחרת' });
};

router.get('/switches/:id/wall-points', requireAuth, async (req, res) => {
  try {
    const result = await client.query(
      `${POINT_SELECT} WHERE w.switch_id = $1 ORDER BY w.port_number`,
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

    const { error, values } = await validateWallPoint(req.body, networkSwitch);
    if (error) return res.status(400).json({ error });

    const result = await client.query(
      `INSERT INTO wall_points
        (switch_id, point_label, office, port_number, notes, employee_name, employee_email,
         equipment_id, accessory_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        networkSwitch.id,
        values.pointLabel,
        values.office,
        values.portNumber,
        values.notes,
        values.employeeName,
        values.employeeEmail,
        values.equipmentId,
        values.accessoryId,
      ]
    );

    const row = await selectPoint(result.rows[0].id);
    res.status(201).json({ message: 'הנקודה נשמרה בהצלחה!', row });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) return sendUniqueViolation(res, err);
    res.status(500).json({ error: err.message });
  }
});

// Wall points for an equipment record: points linked directly to it, plus (as a fallback)
// unlinked points of the same employee in the record's building and office.
router.get('/equipment/:id/wall-points', requireAuth, async (req, res) => {
  try {
    const result = await client.query(
      `SELECT w.id, w.point_label, w.port_number, w.office, w.notes,
              COALESCE(w.equipment_id = f.id, false) AS direct,
              s.id AS switch_id, s.name AS switch_name, s.ip_address AS switch_ip,
              s.manufacturer AS switch_manufacturer, s.mac_address AS switch_mac,
              s.poe_ports AS switch_poe_ports, s.port_count AS switch_port_count,
              s.location AS switch_location
       FROM forms f
       JOIN wall_points w
         ON w.equipment_id = f.id
         OR (
           w.equipment_id IS NULL
           AND w.accessory_id IS NULL
           AND w.employee_name = TRIM(f.name)
           AND COALESCE(w.employee_email, '') = COALESCE(TRIM(f.email), '')
           AND w.office = TRIM(f.office)
         )
       JOIN network_switches s
         ON s.id = w.switch_id
        AND (w.equipment_id = f.id OR s.building = TRIM(f.building))
       WHERE f.id = $1
       ORDER BY direct DESC, s.name, w.port_number`,
      [req.params.id]
    );
    res.json(result.rows);
  } catch (err) {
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
    const { error, values } = await validateWallPoint(req.body, networkSwitch);
    if (error) return res.status(400).json({ error });

    await client.query(
      `UPDATE wall_points
       SET point_label = $1, office = $2, port_number = $3, notes = $4,
           employee_name = $5, employee_email = $6, equipment_id = $7, accessory_id = $8
       WHERE id = $9`,
      [
        values.pointLabel,
        values.office,
        values.portNumber,
        values.notes,
        values.employeeName,
        values.employeeEmail,
        values.equipmentId,
        values.accessoryId,
        point.id,
      ]
    );

    const row = await selectPoint(point.id);
    res.json({ message: 'הנקודה עודכנה בהצלחה!', row });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) return sendUniqueViolation(res, err);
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
