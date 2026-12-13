// Purchase dates arrive as 'YYYY-MM-DD' strings. They are shown as DD/MM/YYYY without going
// through Date, so the day never shifts with the time zone.

export const WARRANTY_SOON_DAYS = 60;

export const formatIsoDate = (iso) => {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
};

const DAY_MS = 24 * 60 * 60 * 1000;

const isoDay = (iso) => {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
};

export const todayIso = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

export const daysBetween = (fromIso, toIso) => {
  const from = isoDay(fromIso);
  const to = isoDay(toIso);
  return from === null || to === null ? null : Math.round((to - from) / DAY_MS);
};

// { tone: 'none' | 'good' | 'warning' | 'serious', text } for a warranty end date.
export const warrantyState = (warrantyUntil, today = todayIso()) => {
  const daysLeft = daysBetween(today, warrantyUntil);
  if (daysLeft === null) return { tone: 'none', text: 'לא הוזן' };
  const date = formatIsoDate(warrantyUntil);
  if (daysLeft < 0) return { tone: 'serious', text: `פגה ב-${date}` };
  if (daysLeft === 0) return { tone: 'warning', text: `מסתיימת היום (${date})` };
  if (daysLeft <= WARRANTY_SOON_DAYS) {
    return { tone: 'warning', text: `מסתיימת בעוד ${daysLeft} ימים (${date})` };
  }
  return { tone: 'good', text: `בתוקף עד ${date}` };
};

// Whole years since the purchase date ("לפני 3 שנים"), or '' when unknown.
export const ageText = (purchaseDate, today = todayIso()) => {
  const days = daysBetween(purchaseDate, today);
  if (days === null || days < 0) return '';
  const years = Math.floor(days / 365.25);
  if (years === 0) return 'פחות משנה';
  return years === 1 ? 'שנה' : `${years} שנים`;
};
