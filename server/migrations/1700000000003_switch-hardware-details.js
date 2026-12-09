exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns(
    'network_switches',
    {
      manufacturer: { type: 'varchar(255)' },
      mac_address: { type: 'varchar(17)' },
      poe_ports: { type: 'integer' },
    },
    { ifNotExists: true }
  );
};

exports.down = (pgm) => {
  pgm.dropColumns('network_switches', ['manufacturer', 'mac_address', 'poe_ports'], {
    ifExists: true,
  });
};
