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

// Accepts YYYY-MM-DD, D/M/YYYY, D.M.YYYY, D-M-YYYY and Excel date serial numbers.
// Returns { value } ('YYYY-MM-DD' or null when empty) or { error }.
const parseDate = (input, label) => {
  if (input === undefined || input === null || String(input).trim() === '') return { value: null };

  let iso = null;
  if (typeof input === 'number') {
    const parsed = XLSX.SSF.parse_date_code(input);
    iso = parsed ? toIsoDate(parsed.y, parsed.m, parsed.d) : null;
  } else {
    const text = String(input).trim();
    const isoMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    const localMatch = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (isoMatch) iso = toIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    else if (localMatch) iso = toIsoDate(Number(localMatch[3]), Number(localMatch[2]), Number(localMatch[1]));
  }

  return iso ? { value: iso } : { error: `${label} לא תקין: ${input}` };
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

module.exports = { parseDate, readPurchaseInput, checkOrder, cleanSupplier, MAX_SUPPLIER_LENGTH };
