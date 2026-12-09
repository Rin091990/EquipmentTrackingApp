const pool = require('./db');

// Runs fn(db) inside a transaction on a dedicated connection; rolls back on any error.
const withTransaction = async (fn) => {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await fn(db);
    await db.query('COMMIT');
    return result;
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    db.release();
  }
};

const categoryLabels = {
  computer: 'מחשב',
  phone: 'פלאפון',
  monitor: 'מסך',
  printer: 'מדפסת',
  dockingStation: 'תחנת עגינה',
};

const joinParts = (parts) =>
  parts
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' ');

// Human-readable label of the device on a wall point row (as returned by POINT_SELECT).
const pointDeviceLabel = (point) => {
  if (point.equipment_id) {
    return joinParts([
      categoryLabels[point.equipment_category] || point.equipment_category,
      point.equipment_manufacturer,
      point.equipment_model,
    ]);
  }
  if (point.accessory_id) {
    return joinParts([
      categoryLabels[point.accessory_type] || point.accessory_type,
      point.accessory_manufacturer,
      point.accessory_model || (point.accessory_size ? `${point.accessory_size}"` : ''),
    ]);
  }
  return null;
};

// [field, label, value getter]
const SWITCH_FIELDS = [
  ['manufacturer', 'חברה', (s) => s.manufacturer],
  ['name', 'שם Switch', (s) => s.name],
  ['mac_address', 'כתובת MAC', (s) => s.mac_address],
  ['ip_address', 'כתובת IP', (s) => s.ip_address],
  ['poe_ports', 'POE', (s) => s.poe_ports],
  ['port_count', 'מספר פורטים', (s) => s.port_count],
  ['location', 'מיקום', (s) => s.location],
];

const POINT_FIELDS = [
  ['port_number', 'פורט', (p) => p.port_number],
  ['point_label', 'נקודה בקיר', (p) => p.point_label],
  ['office', 'משרד', (p) => p.office],
  ['device', 'ציוד', pointDeviceLabel],
  ['employee_name', 'עובד', (p) => p.employee_name],
  ['notes', 'הערות', (p) => p.notes],
];

const normalize = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
};

// Field-level changes between two snapshots. Pass null for `before` (create) or `after` (delete).
const diffFields = (fields, before, after) =>
  fields
    .map(([field, label, get]) => ({
      field,
      label,
      old: before ? normalize(get(before)) : null,
      new: after ? normalize(get(after)) : null,
    }))
    .filter((change) => change.old !== change.new);

const recordHistory = (db, entry) =>
  db.query(
    `INSERT INTO network_history
      (entity_type, action, building, switch_id, wall_point_id, switch_name, point_label,
       changes, changed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      entry.entityType,
      entry.action,
      entry.building,
      entry.switchId,
      entry.wallPointId ?? null,
      entry.switchName,
      entry.pointLabel ?? null,
      JSON.stringify(entry.changes),
      entry.changedBy,
    ]
  );

module.exports = {
  withTransaction,
  pointDeviceLabel,
  diffFields,
  recordHistory,
  SWITCH_FIELDS,
  POINT_FIELDS,
};
