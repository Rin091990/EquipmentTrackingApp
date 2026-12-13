// Warranty and age alerts for equipment still in use (active) or waiting for an owner (available).

const DEFAULT_WARRANTY_DAYS = 60;
const DEFAULT_AGE_YEARS = 4;
const AGING_CATEGORIES = ['computer'];

const ALERTS_SQL = `
  SELECT id, NULLIF(TRIM(name), '') AS name, NULLIF(TRIM(email), '') AS email,
         NULLIF(TRIM(building), '') AS building, NULLIF(TRIM(office), '') AS office,
         category, manufacturer, model, serial_number, inventory_serial, status,
         purchase_date, warranty_until, supplier,
         (warranty_until - CURRENT_DATE)::int AS warranty_days_left,
         EXTRACT(YEAR FROM AGE(CURRENT_DATE, purchase_date))::int AS age_years
  FROM forms
  WHERE status IN ('active', 'available')`;

// An integer query parameter within [min, max], or the fallback.
const intParam = (value, fallback, min, max) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
};

const readSettings = (query = {}) => ({
  warrantyDays: intParam(query.warrantyDays, DEFAULT_WARRANTY_DAYS, 1, 365),
  ageYears: intParam(query.ageYears, DEFAULT_AGE_YEARS, 1, 15),
});

const toItem = (row) => ({
  id: row.id,
  name: row.name,
  email: row.email,
  building: row.building,
  office: row.office,
  category: row.category,
  manufacturer: row.manufacturer,
  model: row.model,
  serialNumber: row.serial_number,
  inventorySerial: row.inventory_serial,
  status: row.status,
  purchaseDate: row.purchase_date,
  warrantyUntil: row.warranty_until,
  supplier: row.supplier,
  warrantyDaysLeft: row.warranty_days_left,
  ageYears: row.age_years,
});

const byDate = (key, direction = 1) => (a, b) =>
  direction * String(a[key]).localeCompare(String(b[key])) || a.id - b.id;

const buildAlerts = (rows, settings) => {
  const items = rows.map(toItem);
  const hasWarranty = items.filter((item) => item.warrantyUntil);

  const warrantyExpiring = hasWarranty
    .filter((item) => item.warrantyDaysLeft >= 0 && item.warrantyDaysLeft <= settings.warrantyDays)
    .sort(byDate('warrantyUntil'));
  // Most recently expired first.
  const warrantyExpired = hasWarranty
    .filter((item) => item.warrantyDaysLeft < 0)
    .sort(byDate('warrantyUntil', -1));
  // Oldest first.
  const aging = items
    .filter(
      (item) =>
        AGING_CATEGORIES.includes(item.category) &&
        item.purchaseDate &&
        item.ageYears >= settings.ageYears
    )
    .sort(byDate('purchaseDate'));

  return {
    settings,
    counts: {
      warrantyExpiring: warrantyExpiring.length,
      warrantyExpired: warrantyExpired.length,
      aging: aging.length,
      missingPurchaseDate: items.filter((item) => !item.purchaseDate).length,
      total: items.length,
    },
    warrantyExpiring,
    warrantyExpired,
    aging,
  };
};

module.exports = { ALERTS_SQL, readSettings, buildAlerts, DEFAULT_WARRANTY_DAYS, DEFAULT_AGE_YEARS };
