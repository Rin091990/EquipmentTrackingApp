import { ageText, daysBetween, formatIsoDate, todayIso, warrantyState } from './purchaseFormat';

it('formats ISO dates without shifting the day', () => {
  expect(formatIsoDate('2024-01-05')).toBe('05/01/2024');
  expect(formatIsoDate(null)).toBe('');
  expect(todayIso(new Date(2026, 11, 3))).toBe('2026-12-03');
});

it('counts days between dates', () => {
  expect(daysBetween('2026-12-13', '2027-01-12')).toBe(30);
  expect(daysBetween('2026-12-13', null)).toBeNull();
});

it.each([
  [null, 'none', 'לא הוזן'],
  ['2026-12-01', 'serious', 'פגה ב-01/12/2026'],
  ['2026-12-13', 'warning', 'מסתיימת היום'],
  ['2027-01-12', 'warning', 'מסתיימת בעוד 30 ימים (12/01/2027)'],
  ['2027-06-01', 'good', 'בתוקף עד 01/06/2027'],
])('warrantyState(%p)', (date, tone, text) => {
  const state = warrantyState(date, '2026-12-13');
  expect(state.tone).toBe(tone);
  expect(state.text).toContain(text);
});

it.each([
  ['2026-06-01', 'פחות משנה'],
  ['2025-12-01', 'שנה'],
  ['2022-01-01', '4 שנים'],
  [null, ''],
])('ageText(%p)', (date, text) => {
  expect(ageText(date, '2026-12-13')).toBe(text);
});
