// Fills purchase details of existing equipment from Excel: each row names an item by serial or
// inventory number and gives a purchase date, warranty end date and / or supplier. Empty cells
// keep what is already stored.
const XLSX = require('xlsx');
const { parseDate, checkOrder, cleanSupplier, MAX_SUPPLIER_LENGTH } = require('./purchaseInfo');

const MAX_ROWS = 5000;

const COLUMNS = {
  serial: ['סיריאל', 'מספר סידורי', 'serial', 'serial number', 'serial_number'],
  inventory: ['אינוונטר', 'מספר אינוונטר', 'inventory', 'inventory_serial'],
  purchaseDate: ['תאריך רכישה', 'רכישה', 'purchase date', 'purchase_date'],
  warrantyUntil: ['אחריות עד', 'סיום אחריות', 'תום אחריות', 'warranty', 'warranty until', 'warranty_until'],
  supplier: ['ספק', 'supplier', 'vendor'],
};

const FIELDS = [
  ['purchase_date', 'תאריך רכישה'],
  ['warranty_until', 'אחריות עד'],
  ['supplier', 'ספק'],
];

const normalizeHeader = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const normalizeSerial = (value) => String(value ?? '').replace(/\s+/g, '').toUpperCase();

// Column index of each known column in a header row, or null when the row is not a header.
const readHeader = (cells) => {
  const indexes = {};
  cells.forEach((cell, index) => {
    const header = normalizeHeader(cell);
    Object.entries(COLUMNS).forEach(([key, names]) => {
      if (indexes[key] === undefined && names.includes(header)) indexes[key] = index;
    });
  });
  const hasKey = indexes.serial !== undefined || indexes.inventory !== undefined;
  const hasData = ['purchaseDate', 'warrantyUntil', 'supplier'].some((key) => indexes[key] !== undefined);
  return hasKey && hasData ? indexes : null;
};

// Returns { rows, columns } or { error }. rows: { rowNumber, key, purchase_date?, ... , errors }.
const parsePurchaseFile = (buffer) => {
  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer' });
  } catch (err) {
    return { error: 'לא ניתן לקרוא את הקובץ. יש להעלות קובץ Excel.' };
  }

  for (const sheetName of workbook.SheetNames) {
    const table = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: '' });
    const headerIndex = table.slice(0, 20).findIndex((cells) => readHeader(cells));
    if (headerIndex === -1) continue;

    const columns = readHeader(table[headerIndex]);
    const dataRows = table
      .slice(headerIndex + 1)
      .map((cells, offset) => ({ cells, rowNumber: headerIndex + offset + 2 }))
      .filter(({ cells }) => cells.some((cell) => String(cell).trim() !== ''));
    if (dataRows.length > MAX_ROWS) return { error: `אפשר לייבא עד ${MAX_ROWS} שורות בקובץ אחד` };

    const rows = dataRows.map(({ cells, rowNumber }) => {
      const cell = (key) => (columns[key] === undefined ? '' : cells[columns[key]]);
      const errors = [];
      const row = {
        rowNumber,
        serial: normalizeSerial(cell('serial')),
        inventory: normalizeSerial(cell('inventory')),
        key: String(cell('serial') || cell('inventory') || '').trim(),
        values: {},
        errors,
      };
      [
        ['purchase_date', 'purchaseDate', 'תאריך רכישה'],
        ['warranty_until', 'warrantyUntil', 'תאריך סיום אחריות'],
      ].forEach(([field, key, label]) => {
        const parsed = parseDate(cell(key), label);
        if (parsed.error) errors.push(parsed.error);
        else if (parsed.value) row.values[field] = parsed.value;
      });
      const supplier = cleanSupplier(cell('supplier'));
      if (supplier && supplier.length > MAX_SUPPLIER_LENGTH) errors.push('שם הספק ארוך מדי');
      else if (supplier) row.values.supplier = supplier;
      return row;
    });

    return { rows, columns: Object.keys(columns), sheetName };
  }

  return {
    error: 'לא נמצאה שורת כותרות. צריך עמודת סיריאל או אינוונטר, ועמודה של תאריך רכישה, אחריות עד או ספק.',
  };
};

const itemTitle = (item) =>
  [item.category === 'computer' ? 'מחשב' : item.category === 'phone' ? 'פלאפון' : item.category, item.manufacturer, item.model]
    .filter(Boolean)
    .join(' ');

// equipment: forms rows. Returns { items, summary }.
const planPurchaseImport = (rows, equipment) => {
  const index = (column) => {
    const map = new Map();
    equipment.forEach((item) => {
      const key = normalizeSerial(item[column]);
      if (key) map.set(key, [...(map.get(key) || []), item]);
    });
    return map;
  };
  const bySerial = index('serial_number');
  const byInventory = index('inventory_serial');

  // A value is looked up in its own column first, then in the other one.
  const lookup = (value, own, other) => (value ? own.get(value) || other.get(value) || [] : null);

  const seen = new Map(); // equipment id -> first row number
  const items = rows.map((row) => {
    const base = { rowNumber: row.rowNumber, key: row.key };
    if (!row.serial && !row.inventory) return { ...base, action: 'invalid', error: 'חסר סיריאל או אינוונטר' };

    const fromSerial = lookup(row.serial, bySerial, byInventory);
    const fromInventory = lookup(row.inventory, byInventory, bySerial);
    let matches;
    if (fromSerial && fromInventory) {
      matches = fromSerial.filter((item) => fromInventory.includes(item));
      if (matches.length === 0 && fromSerial.length > 0 && fromInventory.length > 0) {
        return { ...base, action: 'invalid', error: 'הסיריאל והאינוונטר שייכים לפריטים שונים' };
      }
      if (matches.length === 0) matches = [...fromSerial, ...fromInventory];
    } else {
      matches = fromSerial || fromInventory;
    }

    if (matches.length === 0) return { ...base, action: 'not_found', error: 'לא נמצא ציוד עם הסיריאל או האינוונטר הזה' };
    if (matches.length > 1) {
      return {
        ...base,
        action: 'invalid',
        error: `${matches.length} פריטים במערכת עם אותו סיריאל או אינוונטר. כדאי לתקן את הכפילות או להוסיף בקובץ גם את העמודה השנייה.`,
      };
    }

    const [item] = matches;
    const described = {
      ...base,
      equipmentId: item.id,
      title: itemTitle(item),
      employee: item.name ? String(item.name).trim() : null,
      status: item.status,
    };
    if (row.errors.length > 0) return { ...described, action: 'invalid', error: row.errors.join(' · ') };
    if (seen.has(item.id)) {
      return { ...described, action: 'duplicate', error: `הפריט כבר מופיע בשורה ${seen.get(item.id)}` };
    }
    seen.set(item.id, row.rowNumber);

    const next = { ...FIELDS.reduce((acc, [field]) => ({ ...acc, [field]: item[field] || null }), {}), ...row.values };
    const orderError = checkOrder(next.purchase_date, next.warranty_until);
    if (orderError) return { ...described, action: 'invalid', error: orderError };

    const changes = FIELDS.filter(([field]) => (item[field] || null) !== next[field]).map(([field, label]) => ({
      field,
      label,
      old: item[field] || null,
      new: next[field],
    }));
    return {
      ...described,
      action: changes.length > 0 ? 'update' : 'unchanged',
      values: next,
      changes,
    };
  });

  const summary = items.reduce(
    (acc, item) => ({ ...acc, [item.action]: (acc[item.action] || 0) + 1 }),
    { update: 0, unchanged: 0, not_found: 0, invalid: 0, duplicate: 0 }
  );
  return { items, summary };
};

module.exports = { parsePurchaseFile, planPurchaseImport, MAX_ROWS };
