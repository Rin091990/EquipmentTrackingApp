const XLSX = require('xlsx');
const { pointDeviceLabel, diffFields, POINT_FIELDS } = require('./networkHistory');
const { uniqueSheetName } = require('./networkExport');

// Import of wall points for one switch from an Excel sheet in the export's format
// (see networkExport.js). Ports are the key: a row updates the point on its port or creates
// one there. Rows without a wall point label (free ports) are skipped, so an import never
// deletes points. A column missing from the sheet keeps the existing value.

const MAX_HEADER_SEARCH_ROWS = 30;

const COLUMNS = {
  port: ['פורט', 'port'],
  label: ['נקודה בקיר', 'נקודה', 'point', 'wall point'],
  office: ['משרד', 'office'],
  device: ['ציוד', 'device'],
  employee: ['עובד', 'employee'],
  notes: ['הערות', 'notes'],
};
const OPTIONAL_COLUMNS = ['office', 'device', 'employee', 'notes'];

const clean = (value) => {
  const text = String(value ?? '').trim();
  return text || null;
};

// Device labels are matched loosely: case and repeated spaces do not matter.
const labelKey = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

const findColumns = (headerRow) => {
  const headers = headerRow.map((cell) => labelKey(cell));
  const columns = {};
  Object.entries(COLUMNS).forEach(([key, names]) => {
    const index = headers.findIndex((header) => names.includes(header));
    if (index >= 0) columns[key] = index;
  });
  return columns;
};

const readSheetTable = (sheet) => {
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: true });
  const limit = Math.min(rows.length, MAX_HEADER_SEARCH_ROWS);
  for (let index = 0; index < limit; index += 1) {
    const columns = findColumns(rows[index]);
    if (columns.port !== undefined && columns.label !== undefined) {
      return { rows, headerIndex: index, columns };
    }
  }
  return null;
};

// The export puts ["Switch", <name>] at the top of every switch sheet.
const sheetSwitchName = (rows, headerIndex) => {
  const row = rows.slice(0, headerIndex).find((cells) => labelKey(cells[0]) === 'switch');
  return row ? clean(row[1]) : null;
};

// Picks the sheet for networkSwitch and reads its rows.
// Returns { sheetName, rows: [{ rowNumber, port, label, office, device, employee, notes }],
//           columns: { office: bool, ... } } or { error }.
const parseImportFile = (buffer, networkSwitch) => {
  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer' });
  } catch (err) {
    return { error: 'לא ניתן לקרוא את הקובץ. יש להעלות קובץ Excel' };
  }

  const tables = workbook.SheetNames.map((name) => ({
    name,
    table: readSheetTable(workbook.Sheets[name]),
  })).filter((item) => item.table);

  if (tables.length === 0) {
    return { error: 'לא נמצאה בקובץ טבלה עם העמודות "פורט" ו"נקודה בקיר"' };
  }

  const expectedSheet = uniqueSheetName(networkSwitch.name, new Set()).toLowerCase();
  let chosen = tables.find((item) => item.name.toLowerCase() === expectedSheet);
  if (!chosen) {
    if (tables.length > 1) {
      return {
        error: `בקובץ יש כמה גיליונות. יש לייבא קובץ עם גיליון בשם ${networkSwitch.name}`,
      };
    }
    [chosen] = tables;
  }

  const { rows, headerIndex, columns } = chosen.table;
  const namedSwitch = sheetSwitchName(rows, headerIndex);
  if (namedSwitch && labelKey(namedSwitch) !== labelKey(networkSwitch.name)) {
    return {
      error: `הגיליון שייך ל-switch ${namedSwitch} ולא ל-${networkSwitch.name}`,
    };
  }

  const cellText = (cells, key) => (columns[key] === undefined ? null : clean(cells[columns[key]]));

  const parsed = [];
  rows.slice(headerIndex + 1).forEach((cells, offset) => {
    const row = {
      rowNumber: headerIndex + offset + 2,
      portText: cellText(cells, 'port'),
      label: cellText(cells, 'label'),
      office: cellText(cells, 'office'),
      device: cellText(cells, 'device'),
      employee: cellText(cells, 'employee'),
      notes: cellText(cells, 'notes'),
    };
    const hasDetails = row.office || row.device || row.employee || row.notes;
    // Free ports in the export have only a port number (and status): nothing to import.
    if (!row.label && !hasDetails) return;
    parsed.push(row);
  });

  const presentColumns = {};
  OPTIONAL_COLUMNS.forEach((key) => {
    presentColumns[key] = columns[key] !== undefined;
  });

  return { sheetName: chosen.name, rows: parsed, columns: presentColumns };
};

// ---------- Planning ----------

const equipmentDevice = (item) => ({
  kind: 'equipment',
  id: item.id,
  office: clean(item.office),
  ownerName: clean(item.name),
  ownerEmail: clean(item.name) ? clean(item.email) : null,
  fields: {
    equipment_id: item.id,
    equipment_category: item.category,
    equipment_manufacturer: item.manufacturer,
    equipment_model: item.model,
  },
});

const accessoryDevice = (item) => ({
  kind: 'accessory',
  id: item.id,
  office: clean(item.office),
  fields: {
    accessory_id: item.id,
    accessory_type: item.type,
    accessory_manufacturer: item.manufacturer,
    accessory_model: item.model,
    accessory_size: item.size,
  },
});

const deviceKey = (kind, id) => (id ? `${kind}:${id}` : null);
const pointDeviceKey = (point) =>
  deviceKey('equipment', point.equipment_id) || deviceKey('accessory', point.accessory_id);

// equipment: forms rows of the switch's building; accessories: office_accessories rows of the
// building; existingPoints: POINT_SELECT rows of the switch; linkedPoints: every wall point
// (any switch) linked to a device ({ id, switch_id, point_label, equipment_id, accessory_id }).
const planImport = ({ rows, columns, networkSwitch, existingPoints, equipment, accessories, linkedPoints }) => {
  const devices = [...equipment.map(equipmentDevice), ...accessories.map(accessoryDevice)];
  devices.forEach((device) => {
    device.key = deviceKey(device.kind, device.id);
    device.label = labelKey(pointDeviceLabel(device.fields));
  });
  const devicesByKey = new Map(devices.map((device) => [device.key, device]));

  const employeesInOffice = (office) => {
    const seen = new Map();
    equipment
      .filter((item) => clean(item.office) === office && clean(item.name))
      .forEach((item) => {
        const employee = { name: clean(item.name), email: clean(item.email) };
        seen.set(`${employee.name}\u0000${employee.email ?? ''}`, employee);
      });
    return [...seen.values()];
  };

  const pointsByPort = new Map(existingPoints.map((point) => [point.port_number, point]));
  const seenPorts = new Set();

  const items = rows.map((row) => {
    const item = { rowNumber: row.rowNumber, port: row.portText, label: row.label };
    const fail = (error) => ({ ...item, action: 'error', error });

    const port = Number(row.portText);
    if (!Number.isInteger(port) || port < 1 || port > networkSwitch.port_count) {
      return fail(`מספר פורט חייב להיות בין 1 ל-${networkSwitch.port_count}`);
    }
    item.port = port;
    if (seenPorts.has(port)) return fail(`פורט ${port} מופיע בקובץ יותר מפעם אחת`);
    seenPorts.add(port);

    if (!row.label) return fail('חסר מספר נקודה בקיר');

    const before = pointsByPort.get(port) || null;
    const keep = (key, column, current) => (columns[column] ? row[key] : current);
    const office = keep('office', 'office', clean(before?.office));
    const notes = keep('notes', 'notes', clean(before?.notes));

    // Device: matched by its label within the point's office.
    let device = null;
    if (columns.device) {
      if (row.device) {
        if (!office) return fail('כדי לקשר ציוד צריך להזין משרד');
        const matches = devices.filter(
          (candidate) => candidate.office === office && candidate.label === labelKey(row.device)
        );
        const current = matches.find((candidate) => candidate.key === pointDeviceKey(before || {}));
        if (current) device = current;
        else if (matches.length === 1) [device] = matches;
        else if (matches.length === 0) return fail(`הציוד "${row.device}" לא נמצא במשרד ${office}`);
        else return fail(`במשרד ${office} יש כמה פריטים בשם "${row.device}". יש לקשר אותו בטבלה`);
      }
    } else if (before && pointDeviceKey(before)) {
      device = devicesByKey.get(pointDeviceKey(before)) || null;
      if (!device || device.office !== office) {
        return fail(`הציוד המקושר לא רשום במשרד ${office || '(ריק)'}`);
      }
    }

    // Employee: equipment brings its owner; otherwise matched by name within the office.
    let employeeName = null;
    let employeeEmail = null;
    if (device?.kind === 'equipment') {
      employeeName = device.ownerName;
      employeeEmail = device.ownerEmail;
    } else {
      const requested = columns.employee ? row.employee : clean(before?.employee_name);
      if (requested) {
        if (!office) return fail('כדי לקשר עובד צריך להזין משרד');
        const matches = employeesInOffice(office).filter(
          (employee) => labelKey(employee.name) === labelKey(requested)
        );
        const current = matches.find(
          (employee) =>
            employee.name === clean(before?.employee_name) &&
            employee.email === clean(before?.employee_email)
        );
        const employee = current || (matches.length === 1 ? matches[0] : null);
        if (!employee) {
          return fail(
            matches.length === 0
              ? `העובד ${requested} לא רשום במשרד ${office}`
              : `במשרד ${office} יש כמה עובדים בשם ${requested}. יש לבחור אותו בטבלה`
          );
        }
        employeeName = employee.name;
        employeeEmail = employee.email;
      }
    }

    const values = {
      pointLabel: row.label,
      portNumber: port,
      office,
      notes,
      employeeName,
      employeeEmail,
      equipmentId: device?.kind === 'equipment' ? device.id : null,
      accessoryId: device?.kind === 'accessory' ? device.id : null,
    };

    const after = {
      port_number: port,
      point_label: values.pointLabel,
      office,
      notes,
      employee_name: employeeName,
      ...(device ? device.fields : {}),
    };

    if (!before) {
      return { ...item, action: 'create', values, deviceKey: device?.key || null, changes: diffFields(POINT_FIELDS, null, after) };
    }

    const unchanged =
      clean(before.point_label) === values.pointLabel &&
      clean(before.office) === office &&
      clean(before.notes) === notes &&
      clean(before.employee_name) === employeeName &&
      clean(before.employee_email) === employeeEmail &&
      (before.equipment_id ?? null) === values.equipmentId &&
      (before.accessory_id ?? null) === values.accessoryId;

    return {
      ...item,
      action: unchanged ? 'unchanged' : 'update',
      pointId: before.id,
      values,
      deviceKey: device?.key || null,
      deviceChanged: pointDeviceKey(before) !== (device?.key || null),
      changes: unchanged ? [] : diffFields(POINT_FIELDS, before, after),
    };
  });

  // A device can be linked to one point only. Moving it between points of this switch in
  // the same file is fine as long as its current point gets a different device.
  const finalDeviceByPoint = new Map(
    items.filter((item) => item.pointId && item.action !== 'error').map((item) => [item.pointId, item.deviceKey])
  );
  const claimed = new Map();
  items.forEach((item, index) => {
    if (item.action === 'error' || !item.deviceKey) return;

    if (claimed.has(item.deviceKey)) {
      items[index] = {
        ...item,
        action: 'error',
        error: `הציוד כבר משויך בקובץ לפורט ${claimed.get(item.deviceKey)}`,
      };
      return;
    }
    claimed.set(item.deviceKey, item.port);

    const holder = linkedPoints.find(
      (point) => pointDeviceKey(point) === item.deviceKey && point.id !== item.pointId
    );
    const holderReleases =
      holder &&
      holder.switch_id === networkSwitch.id &&
      finalDeviceByPoint.has(holder.id) &&
      finalDeviceByPoint.get(holder.id) !== item.deviceKey;
    if (holder && !holderReleases) {
      items[index] = {
        ...item,
        action: 'error',
        error: `הציוד כבר מקושר לנקודה ${holder.point_label}`,
      };
    }
  });

  const summary = { create: 0, update: 0, unchanged: 0, error: 0 };
  items.forEach((item) => {
    summary[item.action] += 1;
  });

  return { items, summary };
};

module.exports = { parseImportFile, planImport };
