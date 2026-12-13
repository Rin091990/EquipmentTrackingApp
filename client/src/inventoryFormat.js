// Shared text helpers for the inventory count pages.

export const formatDateTime = (value) =>
  value
    ? new Date(value).toLocaleString('he-IL', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '-';

export const countPlace = (count) =>
  `מבנה ${count.building}${count.office ? ` · משרד ${count.office}` : ' · כל המבנה'}`;
