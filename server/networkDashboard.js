// Network dashboard: port usage per building / switch, and wall points that need attention.

const NEAR_FULL_RATIO = 0.8;

const SWITCH_USAGE_SQL = `
  SELECT s.id, s.building, s.name, s.port_count, s.location,
         COUNT(w.id)::int AS used_ports,
         (COUNT(w.equipment_id) + COUNT(w.accessory_id))::int AS linked_points,
         COUNT(w.id) FILTER (
           WHERE w.equipment_id IS NULL AND w.accessory_id IS NULL AND w.employee_name IS NULL
         )::int AS unassigned_points
  FROM network_switches s
  LEFT JOIN wall_points w ON w.switch_id = s.id
  GROUP BY s.id
  ORDER BY s.building, s.name`;

// Points whose link no longer matches reality. Rows are classified in classifyIssue.
const ISSUES_SQL = `
  SELECT w.id, w.point_label, w.port_number, w.office, w.employee_name,
         s.id AS switch_id, s.name AS switch_name, s.building,
         f.id AS equipment_id, f.status AS equipment_status,
         NULLIF(TRIM(f.building), '') AS equipment_building,
         NULLIF(TRIM(f.office), '') AS equipment_office,
         f.category AS equipment_category, f.manufacturer AS equipment_manufacturer,
         f.model AS equipment_model,
         a.id AS accessory_id,
         NULLIF(TRIM(a.building), '') AS accessory_building,
         NULLIF(TRIM(a.office), '') AS accessory_office
  FROM wall_points w
  JOIN network_switches s ON s.id = w.switch_id
  LEFT JOIN forms f ON f.id = w.equipment_id
  LEFT JOIN office_accessories a ON a.id = w.accessory_id
  WHERE (
      f.id IS NOT NULL AND (
        f.status = 'scrapped'
        OR TRIM(f.building) IS DISTINCT FROM s.building
        OR TRIM(f.office) IS DISTINCT FROM w.office
      )
    )
    OR (
      a.id IS NOT NULL AND (
        TRIM(a.building) IS DISTINCT FROM s.building
        OR TRIM(a.office) IS DISTINCT FROM w.office
      )
    )
    OR (
      w.equipment_id IS NULL AND w.employee_name IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM forms e
        WHERE TRIM(e.building) = s.building
          AND TRIM(e.office) = w.office
          AND TRIM(e.name) = w.employee_name
          AND COALESCE(TRIM(e.email), '') = COALESCE(w.employee_email, '')
      )
    )
  ORDER BY s.building, s.name, w.port_number`;

const placeText = (building, office) =>
  [building ? `מבנה ${building}` : null, office ? `משרד ${office}` : null]
    .filter(Boolean)
    .join(', ') || 'מיקום לא ידוע';

// Returns { kind, message } for a row of ISSUES_SQL.
const classifyIssue = (row) => {
  if (row.equipment_id) {
    if (row.equipment_status === 'scrapped') {
      return { kind: 'equipment_scrapped', message: 'הציוד המקושר סומן כגרוט' };
    }
    return {
      kind: 'equipment_moved',
      message: `הציוד המקושר רשום עכשיו ב${placeText(row.equipment_building, row.equipment_office)}`,
    };
  }
  if (row.accessory_id) {
    return {
      kind: 'accessory_moved',
      message: `הציוד הנלווה רשום עכשיו ב${placeText(row.accessory_building, row.accessory_office)}`,
    };
  }
  return {
    kind: 'employee_missing',
    message: `לעובד ${row.employee_name} אין ציוד רשום במשרד ${row.office || '(ריק)'}`,
  };
};

const usageRatio = (used, total) => (total > 0 ? used / total : 0);

const buildDashboard = (switchRows, issueRows) => {
  const switches = switchRows.map((row) => ({
    id: row.id,
    building: row.building,
    name: row.name,
    location: row.location,
    portCount: row.port_count,
    usedPorts: row.used_ports,
    linkedPoints: row.linked_points,
    unassignedPoints: row.unassigned_points,
    usage: usageRatio(row.used_ports, row.port_count),
  }));

  const byBuilding = new Map();
  switches.forEach((item) => {
    const building = byBuilding.get(item.building) || {
      building: item.building,
      switchCount: 0,
      portCount: 0,
      usedPorts: 0,
      linkedPoints: 0,
      unassignedPoints: 0,
      nearFullSwitches: 0,
      issueCount: 0,
    };
    building.switchCount += 1;
    building.portCount += item.portCount;
    building.usedPorts += item.usedPorts;
    building.linkedPoints += item.linkedPoints;
    building.unassignedPoints += item.unassignedPoints;
    if (item.usage >= NEAR_FULL_RATIO) building.nearFullSwitches += 1;
    byBuilding.set(item.building, building);
  });

  const issues = issueRows.map((row) => ({
    pointId: row.id,
    pointLabel: row.point_label,
    port: row.port_number,
    office: row.office,
    building: row.building,
    switchId: row.switch_id,
    switchName: row.switch_name,
    ...classifyIssue(row),
  }));
  issues.forEach((issue) => {
    const building = byBuilding.get(issue.building);
    if (building) building.issueCount += 1;
  });

  const buildings = [...byBuilding.values()].map((building) => ({
    ...building,
    usage: usageRatio(building.usedPorts, building.portCount),
  }));

  const totals = buildings.reduce(
    (sum, building) => ({
      switchCount: sum.switchCount + building.switchCount,
      portCount: sum.portCount + building.portCount,
      usedPorts: sum.usedPorts + building.usedPorts,
      linkedPoints: sum.linkedPoints + building.linkedPoints,
      unassignedPoints: sum.unassignedPoints + building.unassignedPoints,
    }),
    { switchCount: 0, portCount: 0, usedPorts: 0, linkedPoints: 0, unassignedPoints: 0 }
  );

  return {
    nearFullRatio: NEAR_FULL_RATIO,
    totals: {
      ...totals,
      usage: usageRatio(totals.usedPorts, totals.portCount),
      nearFullSwitches: switches.filter((item) => item.usage >= NEAR_FULL_RATIO).length,
      issueCount: issues.length,
    },
    buildings,
    nearFullSwitches: switches
      .filter((item) => item.usage >= NEAR_FULL_RATIO)
      .sort((a, b) => b.usage - a.usage || a.name.localeCompare(b.name)),
    issues,
  };
};

module.exports = { SWITCH_USAGE_SQL, ISSUES_SQL, buildDashboard, classifyIssue, NEAR_FULL_RATIO };
