exports.shorthands = undefined;

// Purchase details for warranty and age alerts. All optional.
exports.up = (pgm) => {
  pgm.addColumns('forms', {
    purchase_date: { type: 'date' },
    warranty_until: { type: 'date' },
    supplier: { type: 'varchar(255)' },
  });
  pgm.createIndex('forms', 'warranty_until');
};

exports.down = (pgm) => {
  pgm.dropIndex('forms', 'warranty_until');
  pgm.dropColumns('forms', ['purchase_date', 'warranty_until', 'supplier']);
};
