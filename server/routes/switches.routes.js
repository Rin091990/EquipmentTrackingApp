const express = require('express');
const client = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const {
  withTransaction,
  diffFields,
  recordHistory,
  SWITCH_FIELDS,
  POINT_FIELDS,
} = require('../networkHistory');
const { buildNetworkWorkbook } = require('../networkExport');
const { SWITCH_USAGE_SQL, ISSUES_SQL, buildDashboard } = require('../networkDashboard');
const { parseImportFile, planImport } = require('../wallPointsImport');
const { POINT_SELECT, selectPoint } = require('../wallPoints');
const {
  NETWORK_CATEGORIES,
  PENDING_EQUIPMENT_SQL,
  FREE_POINTS_SQL,
  buildPendingLinks,
} = require('../pendingLinks');
const { stripReleaseNote } = require('../equipmentRelease');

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

const changedBy = (req) => req.user?.username || 'admin';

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

    const row = await withTransaction(async (db) => {
      const result = await db.query(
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
      const created = result.rows[0];

      await recordHistory(db, {
        entityType: 'switch',
        action: 'create',
        building: created.building,
        switchId: created.id,
        switchName: created.name,
        changes: diffFields(SWITCH_FIELDS, null, created),
        changedBy: changedBy(req),
      });

      return created;
    });

    res.status(201).json({ message: 'ה-switch נשמר בהצלחה!', row });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/switches/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { error, values } = validateSwitch(req.body);
    if (error) return res.status(400).json({ error });

    const usage = await client.query(
      `SELECT s.*, COUNT(w.id)::int AS point_count, COALESCE(MAX(w.port_number), 0) AS max_port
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

    const row = await withTransaction(async (db) => {
      const result = await db.query(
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
      const updated = result.rows[0];
      const changes = diffFields(SWITCH_FIELDS, current, updated);

      if (changes.length > 0) {
        await recordHistory(db, {
          entityType: 'switch',
          action: 'update',
          building: updated.building,
          switchId: updated.id,
          switchName: updated.name,
          changes,
          changedBy: changedBy(req),
        });
      }

      return updated;
    });

    res.json({
      message: 'ה-switch עודכן בהצלחה!',
      row: { ...row, point_count: current.point_count },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/switches/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const existing = await client.query(
      `SELECT s.*, COUNT(w.id)::int AS point_count
       FROM network_switches s
       LEFT JOIN wall_points w ON w.switch_id = s.id
       WHERE s.id = $1
       GROUP BY s.id`,
      [req.params.id]
    );
    const target = existing.rows[0];
    if (!target) {
      return res.status(404).json({ error: 'ה-switch לא נמצא' });
    }

    await withTransaction(async (db) => {
      // Wall points go with the switch (ON DELETE CASCADE); the entry notes how many.
      await db.query('DELETE FROM network_switches WHERE id = $1', [target.id]);
      await recordHistory(db, {
        entityType: 'switch',
        action: 'delete',
        building: target.building,
        switchId: target.id,
        switchName: target.name,
        changes: [
          ...diffFields(SWITCH_FIELDS, target, null),
          { field: 'point_count', label: 'נקודות שנמחקו', old: String(target.point_count), new: null },
        ],
        changedBy: changedBy(req),
      });
    });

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

const pointHistoryEntry = (req, networkSwitch, action, point, changes) => ({
  entityType: 'wall_point',
  action,
  building: networkSwitch.building,
  switchId: networkSwitch.id,
  wallPointId: point.id,
  switchName: networkSwitch.name,
  pointLabel: point.point_label,
  changes,
  changedBy: changedBy(req),
});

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

    const row = await withTransaction(async (db) => {
      const result = await db.query(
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

      const created = await selectPoint(db, result.rows[0].id);
      await recordHistory(
        db,
        pointHistoryEntry(req, networkSwitch, 'create', created, diffFields(POINT_FIELDS, null, created))
      );
      return created;
    });

    res.status(201).json({ message: 'הנקודה נשמרה בהצלחה!', row });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) return sendUniqueViolation(res, err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Excel import ----------

const excelBody = express.raw({
  type: [
    'application/octet-stream',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
  ],
  limit: '8mb',
});

const loadImportContext = async (networkSwitch) => {
  const [existing, equipment, accessories, linked] = await Promise.all([
    client.query(`${POINT_SELECT} WHERE w.switch_id = $1 ORDER BY w.port_number`, [
      networkSwitch.id,
    ]),
    client.query(
      `SELECT id, name, email, office, category, manufacturer, model
       FROM forms WHERE TRIM(building) = $1`,
      [networkSwitch.building]
    ),
    client.query(
      `SELECT id, office, type, manufacturer, model, size
       FROM office_accessories WHERE TRIM(building) = $1`,
      [networkSwitch.building]
    ),
    client.query(
      `SELECT id, switch_id, point_label, equipment_id, accessory_id
       FROM wall_points WHERE equipment_id IS NOT NULL OR accessory_id IS NOT NULL`
    ),
  ]);

  return {
    existingPoints: existing.rows,
    equipment: equipment.rows,
    accessories: accessories.rows,
    linkedPoints: linked.rows,
  };
};

const toPreviewItem = ({ rowNumber, port, label, action, error, changes }) => ({
  rowNumber,
  port,
  label,
  action,
  error: error || null,
  changes: changes || [],
});

// Upload an Excel sheet (the switch's export, edited) to add / update its wall points.
// Without ?apply=true it only returns a preview. With it, every row is applied in one
// transaction, and only if no row has an error.
router.post(
  '/switches/:id/wall-points/import',
  requireAuth,
  requireAdmin,
  excelBody,
  async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'לא נבחר קובץ Excel' });
      }

      const networkSwitch = await findSwitch(req.params.id);
      if (!networkSwitch) {
        return res.status(404).json({ error: 'ה-switch לא נמצא' });
      }

      const parsed = parseImportFile(req.body, networkSwitch);
      if (parsed.error) return res.status(400).json({ error: parsed.error });
      if (parsed.rows.length === 0) {
        return res.status(400).json({ error: 'לא נמצאו בקובץ נקודות לייבוא' });
      }

      const context = await loadImportContext(networkSwitch);
      const { items, summary } = planImport({
        rows: parsed.rows,
        columns: parsed.columns,
        networkSwitch,
        ...context,
      });
      const preview = {
        sheetName: parsed.sheetName,
        summary,
        rows: items.map(toPreviewItem),
      };

      if (req.query.apply !== 'true') return res.json(preview);

      if (summary.error > 0) {
        return res.status(400).json({ ...preview, error: 'יש שורות עם שגיאות. יש לתקן ולנסות שוב' });
      }
      if (summary.create + summary.update === 0) {
        return res.status(400).json({ ...preview, error: 'אין שינויים לשמירה' });
      }

      const pointsById = new Map(context.existingPoints.map((point) => [point.id, point]));
      const updates = items.filter((item) => item.action === 'update');
      const creates = items.filter((item) => item.action === 'create');

      const rows = await withTransaction(async (db) => {
        // Release devices that move first, so a device can move between points in one import.
        const releasing = updates.filter((item) => item.deviceChanged).map((item) => item.pointId);
        if (releasing.length > 0) {
          await db.query(
            'UPDATE wall_points SET equipment_id = NULL, accessory_id = NULL WHERE id = ANY($1::int[])',
            [releasing]
          );
        }

        for (const item of updates) {
          const { values } = item;
          await db.query(
            `UPDATE wall_points
             SET point_label = $1, office = $2, notes = $3, employee_name = $4,
                 employee_email = $5, equipment_id = $6, accessory_id = $7
             WHERE id = $8`,
            [
              values.pointLabel,
              values.office,
              values.notes,
              values.employeeName,
              values.employeeEmail,
              values.equipmentId,
              values.accessoryId,
              item.pointId,
            ]
          );
          const updated = await selectPoint(db, item.pointId);
          const changes = diffFields(POINT_FIELDS, pointsById.get(item.pointId), updated);
          if (changes.length > 0) {
            await recordHistory(db, pointHistoryEntry(req, networkSwitch, 'update', updated, changes));
          }
        }

        for (const item of creates) {
          const { values } = item;
          const result = await db.query(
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
          const created = await selectPoint(db, result.rows[0].id);
          await recordHistory(
            db,
            pointHistoryEntry(req, networkSwitch, 'create', created, diffFields(POINT_FIELDS, null, created))
          );
        }

        const all = await db.query(
          `${POINT_SELECT} WHERE w.switch_id = $1 ORDER BY w.port_number`,
          [networkSwitch.id]
        );
        return all.rows;
      });

      res.json({
        ...preview,
        message: `יובאו ${summary.create} נקודות חדשות ועודכנו ${summary.update}`,
        points: rows,
      });
    } catch (err) {
      if (err.code === UNIQUE_VIOLATION) {
        return res.status(409).json({ error: 'הנתונים השתנו בזמן הייבוא. יש לנסות שוב' });
      }
      res.status(500).json({ error: err.message });
    }
  }
);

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
    const point = await selectPoint(client, req.params.id);
    if (!point) {
      return res.status(404).json({ error: 'הנקודה לא נמצאה' });
    }

    const networkSwitch = await findSwitch(point.switch_id);
    const { error, values } = await validateWallPoint(req.body, networkSwitch);
    if (error) return res.status(400).json({ error });

    const row = await withTransaction(async (db) => {
      await db.query(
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

      const updated = await selectPoint(db, point.id);
      const changes = diffFields(POINT_FIELDS, point, updated);
      if (changes.length > 0) {
        await recordHistory(db, pointHistoryEntry(req, networkSwitch, 'update', updated, changes));
      }
      return updated;
    });

    res.json({ message: 'הנקודה עודכנה בהצלחה!', row });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) return sendUniqueViolation(res, err);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/wall-points/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const point = await selectPoint(client, req.params.id);
    if (!point) {
      return res.status(404).json({ error: 'הנקודה לא נמצאה' });
    }

    const networkSwitch = await findSwitch(point.switch_id);
    await withTransaction(async (db) => {
      await db.query('DELETE FROM wall_points WHERE id = $1', [point.id]);
      await recordHistory(
        db,
        pointHistoryEntry(req, networkSwitch, 'delete', point, diffFields(POINT_FIELDS, point, null))
      );
    });

    res.json({ message: 'הנקודה נמחקה' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Excel export ----------

// Network map of a building (summary + one sheet per switch), or of a single switch.
router.get('/network-export', requireAuth, async (req, res) => {
  try {
    const building = trimOrNull(req.query.building);
    const hasSwitchFilter = Boolean(trimOrNull(req.query.switchId));
    const switchId = hasSwitchFilter ? toPositiveInt(req.query.switchId) : null;

    if (!building) {
      return res.status(400).json({ error: 'נדרש מבנה לייצוא' });
    }
    if (hasSwitchFilter && !switchId) {
      return res.status(400).json({ error: 'מזהה switch לא תקין' });
    }

    const switchesResult = await client.query(
      `SELECT * FROM network_switches
       WHERE building = $1 AND ($2::int IS NULL OR id = $2)
       ORDER BY name`,
      [building, switchId]
    );
    const switches = switchesResult.rows;

    if (switches.length === 0) {
      return res
        .status(404)
        .json({ error: switchId ? 'ה-switch לא נמצא במבנה' : 'אין switches במבנה לייצוא' });
    }

    const pointsResult = await client.query(
      `${POINT_SELECT} WHERE w.switch_id = ANY($1::int[]) ORDER BY w.switch_id, w.port_number`,
      [switches.map((networkSwitch) => networkSwitch.id)]
    );

    const buffer = buildNetworkWorkbook({
      switches,
      points: pointsResult.rows,
      withSummary: !switchId,
      exportedAt: new Date().toLocaleDateString('he-IL'),
    });

    const baseName = switchId ? switches[0].name : building;
    const fileName = `network-${baseName}-${new Date().toISOString().split('T')[0]}.xlsx`.replace(
      /[\\/:*?"<>|]/g,
      '-'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="network.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`
    );
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- History ----------

// Change history, filtered by building, switch or wall point (at least one is required).
router.get('/network-history', requireAuth, async (req, res) => {
  try {
    const building = trimOrNull(req.query.building);
    const switchId = trimOrNull(req.query.switchId) ? toPositiveInt(req.query.switchId) : null;
    const wallPointId = trimOrNull(req.query.wallPointId)
      ? toPositiveInt(req.query.wallPointId)
      : null;

    if (!building && !switchId && !wallPointId) {
      return res.status(400).json({ error: 'נדרש מבנה, switch או נקודה' });
    }

    const result = await client.query(
      `SELECT * FROM network_history
       WHERE ($1::varchar IS NULL OR building = $1)
         AND ($2::int IS NULL OR switch_id = $2)
         AND ($3::int IS NULL OR wall_point_id = $3)
       ORDER BY created_at DESC, id DESC
       LIMIT 500`,
      [building, switchId, wallPointId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Dashboard ----------

router.get('/network-dashboard', requireAuth, async (req, res) => {
  try {
    const [switchesResult, issuesResult] = await Promise.all([
      client.query(SWITCH_USAGE_SQL),
      client.query(ISSUES_SQL),
    ]);
    res.json(buildDashboard(switchesResult.rows, issuesResult.rows));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Equipment waiting for a wall point ----------

router.get('/network-pending', requireAuth, async (req, res) => {
  try {
    const [equipmentResult, freePointsResult] = await Promise.all([
      client.query(PENDING_EQUIPMENT_SQL, [NETWORK_CATEGORIES]),
      client.query(FREE_POINTS_SQL),
    ]);
    res.json(buildPendingLinks(equipmentResult.rows, freePointsResult.rows));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Links a free point to equipment in the same building and office. By default the
// "היה מחובר: ..." note is removed, since the point is in use again.
router.post('/wall-points/:id/link', requireAuth, requireAdmin, async (req, res) => {
  try {
    const equipmentId = toPositiveInt(req.body?.equipmentId);
    if (!equipmentId) return res.status(400).json({ error: 'מזהה ציוד לא תקין' });
    const clearReleaseNote = req.body?.clearReleaseNote !== false;

    const point = await selectPoint(client, req.params.id);
    if (!point) return res.status(404).json({ error: 'הנקודה לא נמצאה' });
    if (point.equipment_id || point.accessory_id || point.employee_name) {
      return res.status(409).json({ error: 'הנקודה כבר מקושרת לציוד או לעובד' });
    }

    const networkSwitch = await findSwitch(point.switch_id);
    const equipmentResult = await client.query(
      `SELECT id, status, NULLIF(TRIM(name), '') AS name, NULLIF(TRIM(email), '') AS email,
              TRIM(building) AS building, TRIM(office) AS office
       FROM forms WHERE id = $1`,
      [equipmentId]
    );
    const equipment = equipmentResult.rows[0];
    if (!equipment) return res.status(404).json({ error: 'פריט הציוד לא נמצא' });
    if (equipment.status !== 'active') {
      return res.status(400).json({ error: 'אפשר לקשר לנקודה רק ציוד פעיל' });
    }
    if (equipment.building !== networkSwitch.building || equipment.office !== point.office) {
      return res.status(400).json({
        error: `הציוד רשום במבנה ${equipment.building || '-'} משרד ${equipment.office || '-'}, והנקודה במבנה ${networkSwitch.building} משרד ${point.office || '-'}`,
      });
    }

    const row = await withTransaction(async (db) => {
      // Only a point that is still free is linked (another user may have linked it meanwhile).
      const updated = await db.query(
        `UPDATE wall_points
         SET equipment_id = $1, employee_name = $2, employee_email = $3, notes = $4
         WHERE id = $5 AND equipment_id IS NULL AND accessory_id IS NULL AND employee_name IS NULL
         RETURNING id`,
        [
          equipment.id,
          equipment.name,
          equipment.name ? equipment.email : null,
          clearReleaseNote ? stripReleaseNote(point.notes) : point.notes,
          point.id,
        ]
      );
      if (updated.rows.length === 0) return null;

      const linked = await selectPoint(db, point.id);
      await recordHistory(
        db,
        pointHistoryEntry(req, networkSwitch, 'update', linked, diffFields(POINT_FIELDS, point, linked))
      );
      return linked;
    });

    if (!row) return res.status(409).json({ error: 'הנקודה כבר מקושרת לציוד או לעובד' });
    res.json({ message: `נקודה ${row.point_label} קושרה לציוד`, row });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) return sendUniqueViolation(res, err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Search ----------

const SEARCH_MIN_LENGTH = 2;
const SEARCH_MAX_LENGTH = 100;
const SEARCH_LIMIT = 25;
const MAC_MIN_DIGITS = 4;

// ILIKE pattern for "contains", with the user's % _ \ taken literally.
const containsPattern = (text) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

// A MAC typed in any notation (aa-bb, aabb.cc, AA:BB) matches the stored AA:BB:.. form
// by comparing hex digits only. Returns null when the query is not MAC-like.
const macDigitsPattern = (text) => {
  if (!/^[0-9a-f:.\-\s]+$/i.test(text)) return null;
  const hex = text.replace(/[^0-9a-f]/gi, '');
  return hex.length >= MAC_MIN_DIGITS ? `%${hex}%` : null;
};

// Searches switches (name, IP, MAC, company, location) and wall points (label, office,
// employee, device, notes) across all buildings.
router.get('/network-search', requireAuth, async (req, res) => {
  const query = String(req.query.q ?? '').trim();

  if (query.length < SEARCH_MIN_LENGTH) {
    return res.status(400).json({ error: `יש להקליד לפחות ${SEARCH_MIN_LENGTH} תווים` });
  }
  if (query.length > SEARCH_MAX_LENGTH) {
    return res.status(400).json({ error: 'החיפוש ארוך מדי' });
  }

  const pattern = containsPattern(query);
  const macPattern = macDigitsPattern(query);

  try {
    const switchesResult = await client.query(
      `SELECT s.id, s.building, s.name, s.manufacturer, s.ip_address, s.mac_address,
              s.location, s.port_count
       FROM network_switches s
       WHERE s.name ILIKE $1 OR s.ip_address ILIKE $1 OR s.manufacturer ILIKE $1
          OR s.location ILIKE $1 OR s.mac_address ILIKE $1
          OR ($2::text IS NOT NULL
              AND regexp_replace(s.mac_address, '[^0-9A-Fa-f]', '', 'g') ILIKE $2)
       ORDER BY s.building, s.name
       LIMIT ${SEARCH_LIMIT + 1}`,
      [pattern, macPattern]
    );

    const pointsResult = await client.query(
      `SELECT p.*, s.building, s.name AS switch_name, s.ip_address AS switch_ip
       FROM (${POINT_SELECT}) p
       JOIN network_switches s ON s.id = p.switch_id
       WHERE p.point_label ILIKE $1 OR p.office ILIKE $1 OR p.notes ILIKE $1
          OR p.employee_name ILIKE $1 OR p.employee_email ILIKE $1
          OR p.equipment_manufacturer ILIKE $1 OR p.equipment_model ILIKE $1
          OR p.accessory_manufacturer ILIKE $1 OR p.accessory_model ILIKE $1
       ORDER BY s.building, s.name, p.port_number
       LIMIT ${SEARCH_LIMIT + 1}`,
      [pattern]
    );

    res.json({
      switches: switchesResult.rows.slice(0, SEARCH_LIMIT),
      points: pointsResult.rows.slice(0, SEARCH_LIMIT),
      truncated:
        switchesResult.rows.length > SEARCH_LIMIT || pointsResult.rows.length > SEARCH_LIMIT,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
