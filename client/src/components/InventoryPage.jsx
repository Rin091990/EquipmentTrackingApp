import { useCallback, useEffect, useMemo, useState } from 'react';
import GlobalFeedback from './GlobalFeedback';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import PageHeader from './PageHeader';
import StatusMessage from './StatusMessage';
import InventoryCountView from './InventoryCountView';
import { countPlace, formatDateTime } from '../inventoryFormat';

// Buildings and their offices, from the equipment list.
const placesOf = (rows) => {
  const places = new Map();
  rows.forEach((row) => {
    const building = row.building?.trim();
    if (!building || row.status === 'scrapped') return;
    const offices = places.get(building) || new Set();
    const office = String(row.office ?? '').trim();
    if (office) offices.add(office);
    places.set(building, offices);
  });
  return [...places.entries()]
    .map(([building, offices]) => ({
      building,
      offices: [...offices].sort((a, b) => a.localeCompare(b, 'he', { numeric: true })),
    }))
    .sort((a, b) => a.building.localeCompare(b.building, 'he'));
};

// Physical inventory counts: start a count of a building or office, continue an open one,
// or look at the report of a finished one.
function InventoryPage({
  notification,
  onCloseNotification,
  deleteCandidateId,
  onCancelDelete,
  onConfirmDelete,
  onBack,
  onLogout,
  api,
  isAdmin = false,
  rows = [],
  onNotify,
  onEquipmentChanged,
}) {
  const [counts, setCounts] = useState(null);
  const [error, setError] = useState('');
  const [openCount, setOpenCount] = useState(null);
  const [form, setForm] = useState({ building: '', office: '' });
  const [starting, setStarting] = useState(false);

  const places = useMemo(() => placesOf(rows), [rows]);
  const offices = places.find((place) => place.building === form.building)?.offices || [];

  const handleRequestError = useCallback(
    (err, prefix) => {
      if (err.response?.status === 401) {
        onLogout();
        return;
      }
      onNotify?.(`${prefix}: ${err.response?.data?.error || err.message}`, 'error');
    },
    [onLogout, onNotify]
  );

  const loadCounts = useCallback(async () => {
    try {
      setError('');
      const response = await api.get('/inventory-counts');
      setCounts(response.data);
    } catch (err) {
      if (err.response?.status === 401) {
        onLogout();
        return;
      }
      setError(err.response?.data?.error || err.message);
    }
  }, [api, onLogout]);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  const openCountById = async (id) => {
    try {
      const response = await api.get(`/inventory-counts/${id}`);
      setOpenCount(response.data);
    } catch (err) {
      handleRequestError(err, 'שגיאה בטעינת הספירה');
    }
  };

  const startCount = async (event) => {
    event.preventDefault();
    try {
      setStarting(true);
      const response = await api.post('/inventory-counts', form);
      onNotify?.(response.data.message, 'success');
      setOpenCount(response.data.count);
      setForm({ building: '', office: '' });
      loadCounts();
    } catch (err) {
      handleRequestError(err, 'לא ניתן להתחיל ספירה');
    } finally {
      setStarting(false);
    }
  };

  const closeCount = () => {
    setOpenCount(null);
    loadCounts();
  };

  return (
    <div className="app-container">
      <GlobalFeedback notification={notification} onClose={onCloseNotification} />
      <DeleteConfirmDialog
        open={Boolean(deleteCandidateId)}
        onCancel={onCancelDelete}
        onConfirm={onConfirmDelete}
      />
      <PageHeader
        title="ספירת מלאי"
        subtitle="סריקת הציוד בשטח והשוואה לרישום במערכת"
        onBack={openCount ? closeCount : onBack}
        onLogout={onLogout}
      />

      {openCount ? (
        <InventoryCountView
          key={openCount.id}
          count={openCount}
          api={api}
          isAdmin={isAdmin}
          onChange={setOpenCount}
          onClosed={closeCount}
          onNotify={onNotify}
          onRequestError={handleRequestError}
          onEquipmentChanged={onEquipmentChanged}
        />
      ) : (
        <>
          {isAdmin && (
            <section className="form-section inventory-start" aria-labelledby="inventory-start-title">
              <h2 id="inventory-start-title">ספירה חדשה</h2>
              <p className="inventory-hint">
                הספירה כוללת את כל הציוד הפעיל שרשום במקום שנבחר. בשטח סורקים או מקלידים
                סיריאל או אינוונטר של כל פריט.
              </p>
              <form className="inventory-start-form" onSubmit={startCount}>
                <label htmlFor="inventory-building">
                  מבנה
                  <select
                    id="inventory-building"
                    value={form.building}
                    onChange={(event) => setForm({ building: event.target.value, office: '' })}
                    required
                  >
                    <option value="">בחר מבנה</option>
                    {places.map((place) => (
                      <option key={place.building} value={place.building}>
                        {place.building}
                      </option>
                    ))}
                  </select>
                </label>
                <label htmlFor="inventory-office">
                  משרד
                  <select
                    id="inventory-office"
                    value={form.office}
                    onChange={(event) => setForm((current) => ({ ...current, office: event.target.value }))}
                    disabled={!form.building}
                  >
                    <option value="">כל המבנה</option>
                    {offices.map((office) => (
                      <option key={office} value={office}>
                        {office}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="btn btn-primary" disabled={starting || !form.building}>
                  {starting ? 'מתחיל...' : 'התחל ספירה'}
                </button>
              </form>
            </section>
          )}

          <section className="table-section inventory-counts" aria-labelledby="inventory-list-title">
            <h2 id="inventory-list-title">ספירות</h2>
            {error ? (
              <>
                <StatusMessage>שגיאה בטעינת הספירות: {error}</StatusMessage>
                <button type="button" className="btn btn-secondary" onClick={loadCounts}>
                  נסה שוב
                </button>
              </>
            ) : !counts ? (
              <StatusMessage>טוען ספירות...</StatusMessage>
            ) : counts.length === 0 ? (
              <StatusMessage>עדיין לא נעשו ספירות מלאי.</StatusMessage>
            ) : (
              <div className="table-wrapper">
                <table className="dashboard-table">
                  <thead>
                    <tr>
                      <th scope="col">מקום</th>
                      <th scope="col">התחילה</th>
                      <th scope="col">סטטוס</th>
                      <th scope="col">נמצאו</th>
                      <th scope="col">חסרים</th>
                      <th scope="col">לא צפויים</th>
                    </tr>
                  </thead>
                  <tbody>
                    {counts.map((count) => (
                      <tr key={count.id}>
                        <td>
                          <button
                            type="button"
                            className="dashboard-link"
                            onClick={() => openCountById(count.id)}
                          >
                            {countPlace(count)}
                          </button>
                        </td>
                        <td>
                          {formatDateTime(count.startedAt)}
                          {count.startedBy ? ` · ${count.startedBy}` : ''}
                        </td>
                        <td>
                          <span className={`inventory-status inventory-status-${count.status}`}>
                            {count.status === 'open' ? 'פתוחה' : 'הסתיימה'}
                          </span>
                        </td>
                        <td>
                          {count.summary.found} / {count.summary.expected}
                        </td>
                        <td>{count.status === 'open' ? '-' : count.summary.missing}</td>
                        <td>{count.summary.extra || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export default InventoryPage;
