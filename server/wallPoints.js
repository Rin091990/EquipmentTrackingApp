// Shared wall point query: a point with its linked device (equipment or accessory).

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

const selectPoint = async (db, pointId) => {
  const result = await db.query(`${POINT_SELECT} WHERE w.id = $1`, [pointId]);
  return result.rows[0] || null;
};

module.exports = { POINT_SELECT, selectPoint };
