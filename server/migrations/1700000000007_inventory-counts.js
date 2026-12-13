exports.shorthands = undefined;

exports.up = (pgm) => {
  // A physical inventory count of a building, or of one office in it.
  pgm.createTable('inventory_counts', {
    id: 'id',
    building: { type: 'varchar(255)', notNull: true },
    office: { type: 'varchar(255)' }, // null = the whole building
    status: { type: 'varchar(20)', notNull: true, default: 'open' }, // 'open' | 'done'
    started_by: { type: 'varchar(255)' },
    started_at: { type: 'timestamp', notNull: true, default: pgm.func('current_timestamp') },
    finished_by: { type: 'varchar(255)' },
    finished_at: { type: 'timestamp' },
  });
  pgm.createIndex('inventory_counts', ['building', 'started_at']);

  // One row per item expected in the count (snapshot taken when it started), plus items
  // scanned during the count that were not expected. equipment_id has no foreign key on
  // purpose: a finished count must outlive the equipment it describes.
  pgm.createTable('inventory_count_items', {
    id: 'id',
    count_id: {
      type: 'integer',
      notNull: true,
      references: 'inventory_counts',
      onDelete: 'CASCADE',
    },
    equipment_id: { type: 'integer' }, // null for a scanned value that is not in the system
    // 'pending' | 'found' | 'missing' | 'unexpected' (in the system, not expected here)
    // | 'unknown' (not in the system)
    result: { type: 'varchar(20)', notNull: true, default: 'pending' },
    category: { type: 'varchar(50)' },
    manufacturer: { type: 'varchar(255)' },
    model: { type: 'varchar(255)' },
    serial_number: { type: 'varchar(255)' },
    inventory_serial: { type: 'varchar(255)' },
    employee_name: { type: 'varchar(255)' },
    // Where the system had the item when it was added to the count.
    registered_building: { type: 'varchar(255)' },
    registered_office: { type: 'varchar(255)' },
    registered_status: { type: 'varchar(20)' },
    found_office: { type: 'varchar(255)' },
    scanned_value: { type: 'varchar(255)' },
    checked_by: { type: 'varchar(255)' },
    checked_at: { type: 'timestamp' },
    location_applied_at: { type: 'timestamp' },
  });
  pgm.createIndex('inventory_count_items', 'count_id');
  pgm.createIndex('inventory_count_items', ['count_id', 'equipment_id'], {
    unique: true,
    where: 'equipment_id IS NOT NULL',
    name: 'inventory_count_items_equipment_unique',
  });
};

exports.down = (pgm) => {
  pgm.dropTable('inventory_count_items');
  pgm.dropTable('inventory_counts');
};
