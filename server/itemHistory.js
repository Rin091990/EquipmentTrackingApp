// History of equipment records (item_history): one row per change, with the record's
// state before and after.

const STATUS_LABELS = {
  active: 'פעיל',
  available: 'פנוי',
  scrapped: 'נגרט',
};

const statusLabel = (status) => STATUS_LABELS[status] || STATUS_LABELS.active;

// [key, label, value getter] of the fields tracked in item_history.
const ITEM_FIELDS = [
  ['name', 'שם עובד', (row) => row.name],
  ['email', 'דוא"ל', (row) => row.email],
  ['building', 'מבנה', (row) => row.building],
  ['office', 'משרד', (row) => row.office],
  ['status', 'סטטוס', (row) => statusLabel(row.status)],
  ['inventory_serial', 'אינוונטר', (row) => row.inventory_serial],
  ['purchase_date', 'תאריך רכישה', (row) => row.purchase_date],
  ['warranty_until', 'אחריות עד', (row) => row.warranty_until],
  ['supplier', 'ספק', (row) => row.supplier],
];

const changedItemFields = (before, after) =>
  ITEM_FIELDS.map(([key, label, get]) => ({
    key,
    label,
    oldValue: get(before),
    newValue: get(after),
  })).filter((field) => String(field.oldValue || '') !== String(field.newValue || ''));

// Writes one history row when something changed. Returns the changed fields.
const recordItemHistory = async (db, before, after, changedBy, changedFields = changedItemFields(before, after)) => {
  if (changedFields.length === 0) return changedFields;

  const labels = changedFields.map((field) => field.label).join(', ');
  await db.query(
    `INSERT INTO item_history
      (
        item_id,
        serial_number,
        inventory_serial,
        field_name,
        old_value,
        new_value,
        change_summary,
        name,
        email,
        building,
        office,
        category,
        status,
        manufacturer,
        model,
        color,
        storage,
        previous_serial_number,
        previous_inventory_serial,
        previous_name,
        previous_email,
        previous_building,
        previous_office,
        previous_category,
        previous_status,
        previous_manufacturer,
        previous_model,
        previous_color,
        previous_storage,
        changed_by
      )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
       $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
       $21, $22, $23, $24, $25, $26, $27, $28, $29, $30
     )`,
    [
      after.id,
      after.serial_number,
      after.inventory_serial,
      labels,
      changedFields.map((field) => `${field.label}: ${field.oldValue || '-'}`).join(' | '),
      changedFields.map((field) => `${field.label}: ${field.newValue || '-'}`).join(' | '),
      labels,
      after.name,
      after.email,
      after.building,
      after.office,
      after.category,
      after.status,
      after.manufacturer,
      after.model,
      after.color,
      after.storage,
      before.serial_number,
      before.inventory_serial,
      before.name,
      before.email,
      before.building,
      before.office,
      before.category,
      before.status,
      before.manufacturer,
      before.model,
      before.color,
      before.storage,
      changedBy,
    ]
  );
  return changedFields;
};

module.exports = { STATUS_LABELS, statusLabel, changedItemFields, recordItemHistory };
