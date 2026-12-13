// Physical inventory counts: walk a building (or one office), scan or type each item's
// serial, and get a report of what was found, found in another office, missing, or not
// expected at all.
const { statusLabel } = require('./itemHistory');

const CATEGORY_LABELS = { computer: 'מחשב', phone: 'פלאפון' };

// Results of rows that were expected when the count started (the snapshot).
const EXPECTED_RESULTS = ['pending', 'found', 'missing'];

const trimmed = (value) => String(value ?? '').trim();

// Serials are compared without spaces and case.
const normalizeSerial = (value) => trimmed(value).replace(/\s+/g, '').toUpperCase();

// SQL expression for a serial column normalized like normalizeSerial.
const normalizedColumn = (column) => `UPPER(REGEXP_REPLACE(COALESCE(${column}, ''), '\\s+', '', 'g'))`;

const itemTitle = (item) =>
  [CATEGORY_LABELS[item.category] || item.category, item.manufacturer, item.model]
    .filter(Boolean)
    .join(' ') || 'פריט';

const placeText = (building, office) =>
  [building ? `מבנה ${building}` : null, office ? `משרד ${office}` : null].filter(Boolean).join(', ');

// The item can be moved to where it was found: an active item, found in the count's building,
// registered somewhere else, and not moved yet.
const needsLocationUpdate = (count, row) =>
  Boolean(
    row.equipment_id &&
      ['found', 'unexpected'].includes(row.result) &&
      trimmed(row.found_office) &&
      row.registered_status === 'active' &&
      !row.location_applied_at &&
      (trimmed(row.registered_building) !== trimmed(count.building) ||
        trimmed(row.registered_office) !== trimmed(row.found_office))
  );

const toItem = (count, row) => ({
  id: row.id,
  equipmentId: row.equipment_id,
  result: row.result,
  category: row.category,
  manufacturer: row.manufacturer,
  model: row.model,
  serialNumber: row.serial_number,
  inventorySerial: row.inventory_serial,
  employeeName: row.employee_name,
  registeredBuilding: row.registered_building,
  registeredOffice: row.registered_office,
  registeredStatus: row.registered_status,
  foundOffice: row.found_office,
  scannedValue: row.scanned_value,
  checkedBy: row.checked_by,
  checkedAt: row.checked_at,
  locationAppliedAt: row.location_applied_at,
  needsLocationUpdate: needsLocationUpdate(count, row),
});

const emptySummary = () => ({
  expected: 0,
  found: 0,
  misplaced: 0,
  missing: 0,
  pending: 0,
  unexpected: 0,
  unknown: 0,
});

const summarize = (items) =>
  items.reduce((summary, item) => {
    if (EXPECTED_RESULTS.includes(item.result)) summary.expected += 1;
    summary[item.result] = (summary[item.result] || 0) + 1;
    if (item.needsLocationUpdate) summary.misplaced += 1;
    return summary;
  }, emptySummary());

const toCount = (row) => ({
  id: row.id,
  building: row.building,
  office: row.office,
  status: row.status,
  startedBy: row.started_by,
  startedAt: row.started_at,
  finishedBy: row.finished_by,
  finishedAt: row.finished_at,
});

const buildCountView = (countRow, itemRows) => {
  const items = itemRows.map((row) => toItem(countRow, row));
  return { ...toCount(countRow), summary: summarize(items), items };
};

// Message shown after a scan, by outcome.
const scanMessage = (outcome, item, value) => {
  const title = `${itemTitle(item)}${item.employeeName ? ` · ${item.employeeName}` : ''}`;
  switch (outcome) {
    case 'found':
      return `נמצא: ${title}`;
    case 'misplaced':
      return `נמצא במשרד ${item.foundOffice}, רשום ב${placeText(item.registeredBuilding, item.registeredOffice)}: ${title}`;
    case 'already':
      return `כבר נספר: ${item.equipmentId ? title : value}`;
    case 'unexpected':
      if (item.registeredStatus !== 'active') {
        return `לא היה צפוי כאן: ${title} רשום כ${statusLabel(item.registeredStatus)}`;
      }
      return `לא היה צפוי כאן: ${title} רשום ב${placeText(item.registeredBuilding, item.registeredOffice) || 'מיקום לא ידוע'}`;
    default:
      return `הערך ${value} לא קיים במערכת`;
  }
};

module.exports = {
  EXPECTED_RESULTS,
  normalizeSerial,
  normalizedColumn,
  needsLocationUpdate,
  buildCountView,
  summarize,
  toCount,
  scanMessage,
  itemTitle,
};
