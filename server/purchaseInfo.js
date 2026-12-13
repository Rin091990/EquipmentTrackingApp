// Purchase details of an equipment item: purchase date, warranty end date and supplier.
// Dates are kept as 'YYYY-MM-DD' strings end to end.
const XLSX = require('xlsx');

const MIN_YEAR = 1990;
const MAX_YEAR = 2100;
const MAX_SUPPLIER_LENGTH = 255;

const pad = (number) => String(number).padStart(2, '0');

const toIsoDate = (year, month, day) => {
  if (year < MIN_YEAR || year > MAX_YEAR) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  // Rejects dates like 31/02 that roll over to another month.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return `${year}-${pad(month)}-${pad(day)}`;
};

// Year first (2024-01-15, 2024/1/15, optionally followed by a time).
const YEAR_FIRST = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/;
// Day and month first, in either order (15/01/2024, 01/15/2024, 15.1.2024).
const YEAR_LAST = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T].*)?$/;

// Accepts YYYY-MM-DD (also with / or . and a time), D/M/YYYY, D.M.YYYY, D-M-YYYY and Excel
// date serial numbers. order: 'dmy' (default, Israeli) or 'mdy' (US) for year-last dates.
// Returns { value } ('YYYY-MM-DD' or null when empty) or { error }.
const parseDate = (input, label, order = 'dmy') => {
  if (input === undefined || input === null || String(input).trim() === '') return { value: null };

  let iso = null;
  if (typeof input === 'number') {
    const parsed = XLSX.SSF.parse_date_code(input);
    iso = parsed ? toIsoDate(parsed.y, parsed.m, parsed.d) : null;
  } else {
    const text = String(input).trim();
    const yearFirst = text.match(YEAR_FIRST);
    const yearLast = text.match(YEAR_LAST);
    if (yearFirst) iso = toIsoDate(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]));
    else if (yearLast) {
      const [first, second, year] = [Number(yearLast[1]), Number(yearLast[2]), Number(yearLast[3])];
      iso = order === 'mdy' ? toIsoDate(year, first, second) : toIsoDate(year, second, first);
    }
  }

  return iso ? { value: iso } : { error: `${label} לא תקין: ${input}` };
};

// Day/month order of the year-last text dates in a list of cells: 'dmy', 'mdy', null when
// every date reads the same both ways (or there are none), or 'mixed' when some dates are
// clearly D/M and others clearly M/D.
const detectDateOrder = (values) => {
  let dmy = false;
  let mdy = false;
  values.forEach((value) => {
    if (typeof value !== 'string') return;
    const match = value.trim().match(YEAR_LAST);
    if (!match) return;
    if (Number(match[1]) > 12) dmy = true;
    if (Number(match[2]) > 12) mdy = true;
  });
  if (dmy && mdy) return 'mixed';
  if (dmy) return 'dmy';
  if (mdy) return 'mdy';
  return null;
};

const checkOrder = (purchaseDate, warrantyUntil) =>
  purchaseDate && warrantyUntil && warrantyUntil < purchaseDate
    ? 'תאריך סיום האחריות מוקדם מתאריך הרכישה'
    : null;

const cleanSupplier = (value) => {
  const text = String(value ?? '').trim();
  return text || null;
};

// Reads { purchaseDate, warrantyUntil, supplier } from a request body.
// Returns { values: { purchase_date, warranty_until, supplier } } or { error }.
const readPurchaseInput = (body = {}) => {
  const purchase = parseDate(body.purchaseDate, 'תאריך רכישה');
  if (purchase.error) return { error: purchase.error };
  const warranty = parseDate(body.warrantyUntil, 'תאריך סיום אחריות');
  if (warranty.error) return { error: warranty.error };
  const supplier = cleanSupplier(body.supplier);
  if (supplier && supplier.length > MAX_SUPPLIER_LENGTH) return { error: 'שם הספק ארוך מדי' };

  const orderError = checkOrder(purchase.value, warranty.value);
  if (orderError) return { error: orderError };

  return {
    values: { purchase_date: purchase.value, warranty_until: warranty.value, supplier },
  };
};

module.exports = {
  parseDate,
  detectDateOrder,
  readPurchaseInput,
  checkOrder,
  cleanSupplier,
  MAX_SUPPLIER_LENGTH,
};
