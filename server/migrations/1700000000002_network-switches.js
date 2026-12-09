exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable(
    'network_switches',
    {
      id: 'id',
      building: { type: 'varchar(255)', notNull: true },
      name: { type: 'varchar(255)', notNull: true },
      location: { type: 'varchar(255)' },
      ip_address: { type: 'varchar(64)' },
      port_count: { type: 'integer', notNull: true, default: 24 },
      created_at: { type: 'timestamp', default: pgm.func('current_timestamp') },
    },
    { ifNotExists: true }
  );
  pgm.createIndex('network_switches', 'building', { ifNotExists: true });

  pgm.createTable(
    'wall_points',
    {
      id: 'id',
      switch_id: {
        type: 'integer',
        notNull: true,
        references: 'network_switches',
        onDelete: 'CASCADE',
      },
      point_label: { type: 'varchar(255)', notNull: true },
      office: { type: 'varchar(255)' },
      port_number: { type: 'integer', notNull: true },
      notes: { type: 'text' },
      created_at: { type: 'timestamp', default: pgm.func('current_timestamp') },
    },
    { ifNotExists: true }
  );
  pgm.addConstraint('wall_points', 'wall_points_switch_port_unique', {
    unique: ['switch_id', 'port_number'],
  });
};

exports.down = (pgm) => {
  pgm.dropTable('wall_points', { ifExists: true });
  pgm.dropTable('network_switches', { ifExists: true });
};
