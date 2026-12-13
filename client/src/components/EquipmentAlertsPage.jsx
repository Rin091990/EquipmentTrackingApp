import { useCallback, useEffect, useState } from 'react';
import GlobalFeedback from './GlobalFeedback';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import PageHeader from './PageHeader';
import StatusMessage from './StatusMessage';
import PurchaseImportDialog from './PurchaseImportDialog';
import { equipmentCategoryLabel, equipmentStatusLabels } from '../constants';
import { ageText, formatIsoDate } from '../purchaseFormat';

const WARRANTY_OPTIONS = [30, 60, 90, 180];
const AGE_OPTIONS = [3, 4, 5, 6];

const itemTitle = (item) =>
  [equipmentCategoryLabel(item.category), item.manufacturer, item.model].filter(Boolean).join(' ');

const ownerText = (item) =>
  item.status === 'available'
    ? `${equipmentStatusLabels.available} · ממתין לשיוך`
    : [item.name, item.building && `מבנה ${item.building}`, item.office && `משרד ${item.office}`]
        .filter(Boolean)
        .join(' · ');

function AlertList({ title, id, items, empty, detail, tone, onOpenItem }) {
  return (
    <section className="table-section" aria-labelledby={id}>
      <h2 id={id}>
        {title} ({items.length})
      </h2>
      {items.length === 0 ? (
        <StatusMessage>{empty}</StatusMessage>
      ) : (
        <ul className="dashboard-list">
          {items.map((item) => (
            <li key={item.id}>
              <button type="button" className="network-search-result" onClick={() => onOpenItem(item)}>
                <strong>{itemTitle(item)}</strong>
                <span className={`warranty-badge warranty-badge-${tone}`}>
                  <span aria-hidden="true">⚠</span> {detail(item)}
                </span>
                <span className="network-search-meta">
                  <span>{ownerText(item)}</span>
                  <span>סיריאל {item.serialNumber || '-'}</span>
                  {item.supplier && <span>ספק {item.supplier}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// Warranty ending soon / expired, and computers old enough to replace, among active and
// available equipment. Clicking an item opens it in the equipment list.
function EquipmentAlertsPage({
  notification,
  onCloseNotification,
  deleteCandidateId,
  onCancelDelete,
  onConfirmDelete,
  onBack,
  onLogout,
  api,
  isAdmin = false,
  onNotify,
  onOpenItem,
  onEquipmentChanged,
}) {
  const [settings, setSettings] = useState({ warrantyDays: 60, ageYears: 4 });
  const [alerts, setAlerts] = useState(null);
  const [error, setError] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const closeImport = useCallback(() => setImportOpen(false), []);

  const load = useCallback(async () => {
    try {
      setError('');
      const response = await api.get('/equipment-alerts', { params: settings });
      setAlerts(response.data);
    } catch (err) {
      if (err.response?.status === 401) {
        onLogout();
        return;
      }
      setError(err.response?.data?.error || err.message);
    }
  }, [api, onLogout, settings]);

  useEffect(() => {
    load();
  }, [load]);

  const handleImported = (message) => {
    setImportOpen(false);
    onNotify?.(message, 'success');
    load();
    onEquipmentChanged?.();
  };

  const handleRequestError = (err) => {
    if (err.response?.status === 401) onLogout();
  };

  const changeSetting = (event) => {
    const { name, value } = event.target;
    setSettings((current) => ({ ...current, [name]: Number(value) }));
  };

  const counts = alerts?.counts;

  return (
    <div className="app-container">
      <GlobalFeedback notification={notification} onClose={onCloseNotification} />
      <DeleteConfirmDialog
        open={Boolean(deleteCandidateId)}
        onCancel={onCancelDelete}
        onConfirm={onConfirmDelete}
      />
      {isAdmin && (
        <PurchaseImportDialog
          api={api}
          open={importOpen}
          onClose={closeImport}
          onImported={handleImported}
          onRequestError={handleRequestError}
        />
      )}
      <PageHeader
        title="אחריות וגיל ציוד"
        subtitle="אחריות שמסתיימת, אחריות שפגה ומחשבים ותיקים"
        onBack={onBack}
        onLogout={onLogout}
      />

      <section className="table-section alerts-toolbar" aria-label="הגדרות התראות">
        <label htmlFor="alerts-warranty-days">
          אחריות שמסתיימת בתוך
          <select id="alerts-warranty-days" name="warrantyDays" value={settings.warrantyDays} onChange={changeSetting}>
            {WARRANTY_OPTIONS.map((days) => (
              <option key={days} value={days}>
                {days} ימים
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="alerts-age-years">
          מחשב ותיק מגיל
          <select id="alerts-age-years" name="ageYears" value={settings.ageYears} onChange={changeSetting}>
            {AGE_OPTIONS.map((years) => (
              <option key={years} value={years}>
                {years} שנים
              </option>
            ))}
          </select>
        </label>
        {isAdmin && (
          <button type="button" className="btn btn-secondary" onClick={() => setImportOpen(true)}>
            ייבוא תאריכים מ-Excel
          </button>
        )}
      </section>

      {error ? (
        <section className="placeholder-section">
          <StatusMessage>שגיאה בטעינת ההתראות: {error}</StatusMessage>
          <button type="button" className="btn btn-secondary" onClick={load}>
            נסה שוב
          </button>
        </section>
      ) : !alerts ? (
        <StatusMessage>טוען...</StatusMessage>
      ) : (
        <>
          {counts.missingPurchaseDate > 0 && (
            <p className="alerts-missing" role="note">
              ל-{counts.missingPurchaseDate} מתוך {counts.total} פריטים פעילים או פנויים אין תאריך רכישה, ולכן
              הם לא נבדקים כאן.
              {isAdmin ? ' אפשר להשלים אותם ב"ייבוא תאריכים מ-Excel" או ב"פרטי רכישה" בפרטי הפריט.' : ''}
            </p>
          )}
          <div className="dashboard-columns">
            <AlertList
              id="alerts-expiring-title"
              title={`אחריות שמסתיימת ב-${alerts.settings.warrantyDays} הימים הקרובים`}
              items={alerts.warrantyExpiring}
              empty="אין אחריות שמסתיימת בתקופה הזו."
              tone="warning"
              detail={(item) =>
                item.warrantyDaysLeft === 0
                  ? `מסתיימת היום`
                  : `בעוד ${item.warrantyDaysLeft} ימים · ${formatIsoDate(item.warrantyUntil)}`
              }
              onOpenItem={onOpenItem}
            />
            <AlertList
              id="alerts-aging-title"
              title={`מחשבים בני ${alerts.settings.ageYears} שנים ומעלה`}
              items={alerts.aging}
              empty="אין מחשבים ותיקים לפי תאריכי הרכישה שהוזנו."
              tone="warning"
              detail={(item) => `נרכש ${formatIsoDate(item.purchaseDate)} · ${ageText(item.purchaseDate)}`}
              onOpenItem={onOpenItem}
            />
          </div>
          <AlertList
            id="alerts-expired-title"
            title="אחריות שפגה"
            items={alerts.warrantyExpired}
            empty="אין ציוד בשימוש שהאחריות שלו פגה."
            tone="serious"
            detail={(item) => `פגה ב-${formatIsoDate(item.warrantyUntil)}`}
            onOpenItem={onOpenItem}
          />
        </>
      )}
    </div>
  );
}

export default EquipmentAlertsPage;
