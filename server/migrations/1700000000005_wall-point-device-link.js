exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns('wall_points', {
    equipment_id: { type: 'integer', references: 'forms', onDelete: 'SET NULL' },
    accessory_id: { type: 'integer', references: 'office_accessories', onDelete: 'SET NULL' },
  });

  // A point is wired to at most one device, and a device sits on at most one point.
  pgm.addConstraint('wall_points', 'wall_points_single_device', {
    check: 'equipment_id IS NULL OR accessory_id IS NULL',
  });
  pgm.createIndex('wall_points', 'equipment_id', {
    name: 'wall_points_equipment_id_unique',
    unique: true,
    where: 'equipment_id IS NOT NULL',
  });
  pgm.createIndex('wall_points', 'accessory_id', {
    name: 'wall_points_accessory_id_unique',
    unique: true,
    where: 'accessory_id IS NOT NULL',
  });

  // Link existing employee points to their equipment when the match is unambiguous:
  // the employee has exactly one item in that office, and no other point claims it.
  pgm.sql(`
    WITH matches AS (
      SELECT w.id AS point_id, MIN(f.id) AS equipment_id
      FROM wall_points w
      JOIN network_switches s ON s.id = w.switch_id
      JOIN forms f
        ON TRIM(f.building) = s.building
       AND TRIM(f.office) = w.office
       AND TRIM(f.name) = w.employee_name
       AND COALESCE(TRIM(f.email), '') = COALESCE(w.employee_email, '')
      WHERE w.employee_name IS NOT NULL
      GROUP BY w.id
      HAVING COUNT(*) = 1
    ),
    unclaimed AS (
      SELECT point_id, equipment_id
      FROM matches
      WHERE equipment_id IN (
        SELECT equipment_id FROM matches GROUP BY equipment_id HAVING COUNT(*) = 1
      )
    )
    UPDATE wall_points w
    SET equipment_id = u.equipment_id
    FROM unclaimed u
    WHERE w.id = u.point_id
  `);
};

exports.down = (pgm) => {
  pgm.dropIndex('wall_points', 'accessory_id', { name: 'wall_points_accessory_id_unique' });
  pgm.dropIndex('wall_points', 'equipment_id', { name: 'wall_points_equipment_id_unique' });
  pgm.dropConstraint('wall_points', 'wall_points_single_device');
  pgm.dropColumns('wall_points', ['equipment_id', 'accessory_id']);
};
