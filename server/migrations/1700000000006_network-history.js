exports.shorthands = undefined;

exports.up = (pgm) => {
  // No foreign keys on purpose: history must outlive the switches and points it describes.
  pgm.createTable('network_history', {
    id: 'id',
    entity_type: { type: 'varchar(20)', notNull: true }, // 'switch' | 'wall_point'
    action: { type: 'varchar(20)', notNull: true }, // 'create' | 'update' | 'delete'
    building: { type: 'varchar(255)' },
    switch_id: { type: 'integer' },
    wall_point_id: { type: 'integer' },
    switch_name: { type: 'varchar(255)' },
    point_label: { type: 'varchar(255)' },
    // [{ field, label, old, new }]
    changes: { type: 'jsonb', notNull: true, default: pgm.func("'[]'::jsonb") },
    changed_by: { type: 'varchar(255)' },
    created_at: { type: 'timestamp', notNull: true, default: pgm.func('current_timestamp') },
  });

  pgm.createIndex('network_history', 'switch_id');
  pgm.createIndex('network_history', 'wall_point_id');
  pgm.createIndex('network_history', ['building', 'created_at']);
};

exports.down = (pgm) => {
  pgm.dropTable('network_history');
};
