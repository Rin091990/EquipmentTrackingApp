const { POINT_SELECT, selectPoint } = require('./wallPoints');
const { diffFields, recordHistory, POINT_FIELDS } = require('./networkHistory');

// When equipment leaves its employee (returned, scrapped or deleted) the wall points it was
// on keep their switch port, lose the device / employee link, and get a short note saying
// what used to be connected ("היה מחובר: מחשב").

const DEVICE_WORDS = {
  computer: 'מחשב',
  phone: 'טלפון',
  printer: 'מדפסת',
  monitor: 'מסך',
  dockingStation: 'תחנת עגינה',
};

const deviceWord = (category) => DEVICE_WORDS[category] || category || 'ציוד';

const NOTE_PREFIX = 'היה מחובר: ';
const NOTE_SEPARATOR = ' · ';

const appendNote = (notes, words) => {
  const unique = [...new Set(words)];
  const note = `${NOTE_PREFIX}${unique.join(' / ')}`;
  const current = String(notes || '').trim();
  // A note that only named the device ("מחשב") is replaced rather than repeated.
  if (!current || unique.includes(current)) return note;
  if (current.includes(note)) return current;
  return `${current}${NOTE_SEPARATOR}${note}`;
};

// Removes the "היה מחובר: ..." part of a note, keeping anything else the user wrote.
const stripReleaseNote = (notes) => {
  const kept = String(notes || '')
    .split(NOTE_SEPARATOR)
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(NOTE_PREFIX));
  return kept.length > 0 ? kept.join(NOTE_SEPARATOR) : null;
};

const POINT_WITH_SWITCH = `
  SELECT p.*, s.building AS switch_building, s.name AS switch_name
  FROM (${POINT_SELECT}) p
  JOIN network_switches s ON s.id = p.switch_id`;

const clearPoint = async (db, point, words, changedBy) => {
  await db.query(
    `UPDATE wall_points
     SET equipment_id = NULL, employee_name = NULL, employee_email = NULL, notes = $1
     WHERE id = $2`,
    [appendNote(point.notes, words), point.id]
  );
  const updated = await selectPoint(db, point.id);
  await recordHistory(db, {
    entityType: 'wall_point',
    action: 'update',
    building: point.switch_building,
    switchId: point.switch_id,
    wallPointId: point.id,
    switchName: point.switch_name,
    pointLabel: point.point_label,
    changes: diffFields(POINT_FIELDS, point, updated),
    changedBy,
  });
  return {
    id: point.id,
    pointLabel: point.point_label,
    port: point.port_number,
    switchName: point.switch_name,
    building: point.switch_building,
    notes: updated?.notes ?? null,
  };
};

const trimmed = (value) => String(value ?? '').trim();

// items: forms rows as they were before the change.
// employeeLeft: also release points assigned to the item's employee (without a device link)
// when that employee has no other active equipment in the office.
// Call BEFORE updating the forms rows, so the history shows the employee being removed.
// Returns the released points.
const releaseEquipmentPoints = async (db, items, { changedBy, employeeLeft = false }) => {
  if (items.length === 0) return [];
  const released = [];
  const categoryById = new Map(items.map((item) => [item.id, item.category]));

  const direct = await db.query(
    `${POINT_WITH_SWITCH} WHERE p.equipment_id = ANY($1::int[]) ORDER BY p.switch_id, p.port_number`,
    [items.map((item) => item.id)]
  );
  for (const point of direct.rows) {
    released.push(await clearPoint(db, point, [deviceWord(categoryById.get(point.equipment_id))], changedBy));
  }

  if (!employeeLeft) return released;

  // One group per employee and office, with the categories they returned there.
  const groups = new Map();
  items.forEach((item) => {
    const name = trimmed(item.name);
    const office = trimmed(item.office);
    if (!name || !office) return;
    const key = JSON.stringify([name, trimmed(item.email), trimmed(item.building), office]);
    const group = groups.get(key) || {
      name,
      email: trimmed(item.email),
      building: trimmed(item.building),
      office,
      words: [],
    };
    group.words.push(deviceWord(item.category));
    groups.set(key, group);
  });

  for (const group of groups.values()) {
    const stillHere = await db.query(
      `SELECT 1 FROM forms
       WHERE status = 'active' AND TRIM(name) = $1 AND COALESCE(TRIM(email), '') = $2
         AND TRIM(building) = $3 AND TRIM(office) = $4 AND NOT (id = ANY($5::int[]))
       LIMIT 1`,
      [group.name, group.email, group.building, group.office, items.map((item) => item.id)]
    );
    if (stillHere.rows.length > 0) continue;

    const points = await db.query(
      `${POINT_WITH_SWITCH}
       WHERE p.equipment_id IS NULL AND p.accessory_id IS NULL
         AND p.employee_name = $1 AND COALESCE(p.employee_email, '') = $2
         AND s.building = $3 AND p.office = $4
       ORDER BY p.switch_id, p.port_number`,
      [group.name, group.email, group.building, group.office]
    );
    for (const point of points.rows) {
      released.push(await clearPoint(db, point, group.words, changedBy));
    }
  }

  return released;
};

module.exports = {
  releaseEquipmentPoints,
  appendNote,
  stripReleaseNote,
  deviceWord,
  NOTE_PREFIX,
};
