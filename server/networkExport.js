const XLSX = require('xlsx');
const { pointDeviceLabel } = require('./networkHistory');

const INVALID_SHEET_CHARS = /[\\/?*[\]:]/g;
const MAX_SHEET_NAME = 31;

// Excel sheet names: max 31 chars, no \ / ? * [ ] :, unique (case-insensitive).
const uniqueSheetName = (name, used) => {
  const base = String(name || 'Switch').replace(INVALID_SHEET_CHARS, '-').trim() || 'Switch';
  let candidate = base.slice(0, MAX_SHEET_NAME);
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) {
    const suffix = ` (${n})`;
    candidate = base.slice(0, MAX_SHEET_NAME - suffix.length) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
};

const cell = (value) => (value === null || value === undefined ? '' : value);

const PORT_HEADERS = ['פורט', 'סטטוס', 'נקודה בקיר', 'משרד', 'ציוד', 'עובד', 'הערות'];

// One sheet per switch: a details block, then one row for every port (free ports included,
// so the printout matches the physical switch).
const buildSwitchSheet = (networkSwitch, points, exportedAt) => {
  const pointsByPort = new Map(points.map((point) => [point.port_number, point]));

  const details = [
    ['Switch', networkSwitch.name],
    ['מבנה', networkSwitch.building],
    ['חברה', cell(networkSwitch.manufacturer)],
    ['כתובת IP', cell(networkSwitch.ip_address)],
    ['כתובת MAC', cell(networkSwitch.mac_address)],
    ['POE', networkSwitch.poe_ports ? `${networkSwitch.poe_ports} פורטים` : ''],
    ['מיקום', cell(networkSwitch.location)],
    ['פורטים בשימוש', `${points.length} / ${networkSwitch.port_count}`],
    ['תאריך הפקה', exportedAt],
  ];

  const portRows = Array.from({ length: networkSwitch.port_count }, (_, index) => {
    const port = index + 1;
    const point = pointsByPort.get(port);
    if (!point) return [port, 'פנוי', '', '', '', '', ''];
    return [
      port,
      'משויך',
      cell(point.point_label),
      cell(point.office),
      cell(pointDeviceLabel(point)),
      cell(point.employee_name),
      cell(point.notes),
    ];
  });

  const sheet = XLSX.utils.aoa_to_sheet([...details, [], PORT_HEADERS, ...portRows]);
  sheet['!cols'] = [
    { wch: 14 },
    { wch: 10 },
    { wch: 14 },
    { wch: 10 },
    { wch: 26 },
    { wch: 20 },
    { wch: 28 },
  ];
  return sheet;
};

const SUMMARY_HEADERS = [
  'Switch',
  'חברה',
  'כתובת IP',
  'כתובת MAC',
  'POE',
  'מיקום',
  'פורטים בשימוש',
  'סה"כ פורטים',
];

const buildSummarySheet = (switches, pointsBySwitch) => {
  const rows = switches.map((networkSwitch) => [
    networkSwitch.name,
    cell(networkSwitch.manufacturer),
    cell(networkSwitch.ip_address),
    cell(networkSwitch.mac_address),
    cell(networkSwitch.poe_ports),
    cell(networkSwitch.location),
    (pointsBySwitch.get(networkSwitch.id) || []).length,
    networkSwitch.port_count,
  ]);

  const sheet = XLSX.utils.aoa_to_sheet([SUMMARY_HEADERS, ...rows]);
  sheet['!cols'] = [
    { wch: 18 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
    { wch: 8 },
    { wch: 24 },
    { wch: 14 },
    { wch: 12 },
  ];
  return sheet;
};

// switches: rows of network_switches; points: wall point rows (POINT_SELECT shape).
// A summary sheet is added when exporting more than one switch (a whole building).
const buildNetworkWorkbook = ({ switches, points, withSummary, exportedAt }) => {
  const workbook = XLSX.utils.book_new();
  // Hebrew content: show every sheet right-to-left.
  workbook.Workbook = { Views: [{ RTL: true }] };

  const pointsBySwitch = new Map();
  points.forEach((point) => {
    const list = pointsBySwitch.get(point.switch_id) || [];
    list.push(point);
    pointsBySwitch.set(point.switch_id, list);
  });

  const usedNames = new Set();
  if (withSummary) {
    XLSX.utils.book_append_sheet(
      workbook,
      buildSummarySheet(switches, pointsBySwitch),
      uniqueSheetName('סיכום', usedNames)
    );
  }

  switches.forEach((networkSwitch) => {
    XLSX.utils.book_append_sheet(
      workbook,
      buildSwitchSheet(networkSwitch, pointsBySwitch.get(networkSwitch.id) || [], exportedAt),
      uniqueSheetName(networkSwitch.name, usedNames)
    );
  });

  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
};

module.exports = { buildNetworkWorkbook, uniqueSheetName };
