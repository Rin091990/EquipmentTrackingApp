exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns(
    'wall_points',
    {
      employee_name: { type: 'varchar(255)' },
      employee_email: { type: 'varchar(255)' },
    },
    { ifNotExists: true }
  );
};

exports.down = (pgm) => {
  pgm.dropColumns('wall_points', ['employee_name', 'employee_email'], { ifExists: true });
};
