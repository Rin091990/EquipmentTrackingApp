// Equipment waiting for a wall point (e.g. after an office move), with suggested free points
// in its office, and points that were freed and still say what used to be connected.
const { deviceWord, NOTE_PREFIX } = require('./equipmentRelease');

// Categories that are plugged into a wall point. Phones in the equipment list are mobiles.
const NETWORK_CATEGORIES = ['computer'];

// Active equipment in a building that has switches, with no point linked to it and no point
// assigned to its employee in its office.
const PENDING_EQUIPMENT_SQL = `
  SELECT f.id, NULLIF(TRIM(f.name), '') AS name, NULLIF(TRIM(f.email), '') AS email,
         TRIM(f.building) AS building, TRIM(f.office) AS office,
         f.category, f.manufacturer, f.model, f.serial_number
  FROM forms f
  WHERE f.status = 'active'
    AND f.category = ANY($1::text[])
    AND NULLIF(TRIM(f.office), '') IS NOT NULL
    AND EXISTS (SELECT 1 FROM network_switches s WHERE s.building = TRIM(f.building))
    AND NOT EXISTS (SELECT 1 FROM wall_points w WHERE w.equipment_id = f.id)
    AND NOT EXISTS (
      SELECT 1 FROM wall_points w
      JOIN network_switches s ON s.id = w.switch_id
      WHERE w.equipment_id IS NULL AND w.accessory_id IS NULL
        AND w.employee_name = TRIM(f.name)
        AND COALESCE(w.employee_email, '') = COALESCE(TRIM(f.email), '')
        AND w.office = TRIM(f.office)
        AND s.building = TRIM(f.building)
    )
  ORDER BY TRIM(f.building), TRIM(f.office), TRIM(f.name), f.id`;

// Points with nothing linked: no equipment, no accessory and no employee.
const FREE_POINTS_SQL = `
  SELECT w.id, w.point_label, w.port_number, w.office, w.notes,
         s.id AS switch_id, s.name AS switch_name, s.building
  FROM wall_points w
  JOIN network_switches s ON s.id = w.switch_id
  WHERE w.equipment_id IS NULL AND w.accessory_id IS NULL AND w.employee_name IS NULL
  ORDER BY s.building, s.name, w.port_number`;

const trimmed = (value) => String(value ?? '').trim();

const isReleased = (notes) => String(notes || '').includes(NOTE_PREFIX);

const toPoint = (row) => ({
  id: row.id,
  pointLabel: row.point_label,
  port: row.port_number,
  office: row.office,
  notes: row.notes,
  building: row.building,
  switchId: row.switch_id,
  switchName: row.switch_name,
  released: isReleased(row.notes),
});

// A point whose note names the same kind of device ("מחשב", "היה מחובר: מחשב") comes first,
// then other freed points, then the rest.
const candidateRank = (point, word) => {
  if (String(point.notes || '').includes(word)) return 0;
  return point.released ? 1 : 2;
};

const buildPendingLinks = (equipmentRows, freePointRows) => {
  const freePoints = freePointRows.map(toPoint);

  const items = equipmentRows.map((row) => {
    const word = deviceWord(row.category);
    const candidates = freePoints
      .filter(
        (point) =>
          point.building === trimmed(row.building) && trimmed(point.office) === trimmed(row.office)
      )
      .map((point) => ({ ...point, rank: candidateRank(point, word) }))
      .sort(
        (a, b) =>
          a.rank - b.rank || a.switchName.localeCompare(b.switchName) || a.port - b.port
      )
      .map(({ rank, ...point }) => ({ ...point, suggested: rank === 0 }));

    return {
      equipmentId: row.id,
      name: row.name,
      email: row.email,
      building: row.building,
      office: row.office,
      category: row.category,
      manufacturer: row.manufacturer,
      model: row.model,
      serialNumber: row.serial_number,
      candidates,
    };
  });

  return {
    items,
    releasedPoints: freePoints.filter((point) => point.released),
  };
};

module.exports = {
  NETWORK_CATEGORIES,
  PENDING_EQUIPMENT_SQL,
  FREE_POINTS_SQL,
  buildPendingLinks,
};
