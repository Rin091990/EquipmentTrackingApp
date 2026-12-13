import { useEffect, useMemo, useRef, useState } from 'react';
import { equipmentCategoryLabel } from '../constants';
import { countPlace, formatDateTime } from '../inventoryFormat';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import StatusMessage from './StatusMessage';

// Scan outcome -> tone and icon. Tone is never shown by color alone.
const OUTCOMES = {
  found: { tone: 'good', icon: '✓' },
  already: { tone: 'info', icon: '↺' },
  misplaced: { tone: 'warning', icon: '⚠' },
  unexpected: { tone: 'warning', icon: '⚠' },
  unknown: { tone: 'serious', icon: '✕' },
};

const itemTitle = (item) =>
  item.equipmentId
    ? [equipmentCategoryLabel(item.category), item.manufacturer, item.model].filter(Boolean).join(' ') ||
      'פריט'
    : 'פריט לא מזוהה';

const serialText = (item) =>
  [
    item.serialNumber ? `סיריאל ${item.serialNumber}` : null,
    item.inventorySerial ? `אינוונטר ${item.inventorySerial}` : null,
  ]
    .filter(Boolean)
    .join(' · ') || (item.scannedValue ? `נסרק: ${item.scannedValue}` : '');

const registeredText = (item) => {
  if (item.registeredStatus === 'available') return 'רשום כציוד פנוי';
  if (item.registeredStatus === 'scrapped') return 'רשום כגרוט';
  if (!item.registeredBuilding) return 'מיקום לא רשום';
  return `רשום במבנה ${item.registeredBuilding} · משרד ${item.registeredOffice || '-'}`;
};

// [text, chip modifier] for an item's state in the count.
const itemState = (item) => {
  if (item.result === 'pending') return ['ממתין', 'pending'];
  if (item.result === 'missing') return ['חסר', 'missing'];
  if (item.result === 'unknown') return ['לא קיים במערכת', 'extra'];
  if (item.locationAppliedAt) return [`הועבר למשרד ${item.foundOffice}`, 'found'];
  if (item.needsLocationUpdate) return [`נמצא במשרד ${item.foundOffice}`, 'misplaced'];
  if (item.result === 'unexpected') return ['לא צפוי כאן', 'extra'];
  return ['נמצא', 'found'];
};

function StateChip({ item }) {
  const [text, modifier] = itemState(item);
  return <span className={`inventory-chip inventory-chip-${modifier}`}>{text}</span>;
}

function ItemText({ item }) {
  return (
    <span className="inventory-item-text">
      <strong>
        {itemTitle(item)}
        {item.employeeName ? ` · ${item.employeeName}` : ''}
      </strong>
      <span className="inventory-item-meta">{serialText(item)}</span>
    </span>
  );
}

function InventoryCountView({
  count,
  api,
  isAdmin,
  onChange,
  onClosed,
  onNotify,
  onRequestError,
  onEquipmentChanged,
}) {
  const open = count.status === 'open';
  const canEdit = isAdmin && open;
  const expectedItems = count.items.filter((item) => ['pending', 'found', 'missing'].includes(item.result));
  const extraItems = count.items.filter((item) => ['unexpected', 'unknown'].includes(item.result));
  const toRelocate = count.items.filter((item) => item.needsLocationUpdate);
  const missingItems = count.items.filter((item) => item.result === 'missing');

  const offices = useMemo(() => {
    const names = new Set(
      count.items
        .filter((item) => item.registeredBuilding === count.building)
        .map((item) => item.registeredOffice)
        .filter(Boolean)
    );
    return [...names].sort((a, b) => a.localeCompare(b, 'he', { numeric: true }));
  }, [count]);

  const groups = useMemo(() => {
    const byOffice = new Map();
    expectedItems.forEach((item) => {
      const office = item.registeredOffice || '-';
      byOffice.set(office, [...(byOffice.get(office) || []), item]);
    });
    return [...byOffice.entries()];
  }, [expectedItems]);

  const [office, setOffice] = useState(count.office || offices[0] || '');
  const [value, setValue] = useState('');
  const [lastScan, setLastScan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // 'finish' | 'cancel'
  const valueRef = useRef(null);

  useEffect(() => {
    if (canEdit) valueRef.current?.focus();
  }, [canEdit]);

  const run = async (request, errorPrefix) => {
    try {
      setBusy(true);
      return await request();
    } catch (err) {
      onRequestError(err, errorPrefix);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const scan = async (event) => {
    event.preventDefault();
    const scanned = value.trim();
    if (!scanned) return;
    const response = await run(
      () => api.post(`/inventory-counts/${count.id}/scan`, { value: scanned, office }),
      'שגיאה בסריקה'
    );
    if (response) {
      setLastScan({ outcome: response.data.outcome, message: response.data.message });
      onChange(response.data.count);
      setValue('');
    }
    valueRef.current?.focus();
  };

  const toggleFound = async (item) => {
    const response = await run(
      () =>
        api.patch(`/inventory-counts/${count.id}/items/${item.id}`, {
          result: item.result === 'found' ? 'pending' : 'found',
        }),
      'שגיאה בעדכון הפריט'
    );
    if (response) onChange(response.data.count);
  };

  const removeExtra = async (item) => {
    const response = await run(
      () => api.delete(`/inventory-counts/${count.id}/items/${item.id}`),
      'שגיאה בהסרת הסריקה'
    );
    if (response) onChange(response.data.count);
  };

  const applyLocation = async (item) => {
    const response = await run(
      () => api.post(`/inventory-counts/${count.id}/items/${item.id}/apply-location`),
      'שגיאה בעדכון המיקום'
    );
    if (response) {
      onChange(response.data.count);
      onNotify?.(response.data.message, 'success');
      onEquipmentChanged?.();
    }
  };

  const confirmAction = async () => {
    const action = confirm;
    setConfirm(null);
    if (action === 'finish') {
      const response = await run(
        () => api.post(`/inventory-counts/${count.id}/finish`),
        'שגיאה בסיום הספירה'
      );
      if (response) {
        onChange(response.data.count);
        onNotify?.(response.data.message, 'success');
      }
    } else if (action === 'cancel') {
      const response = await run(() => api.delete(`/inventory-counts/${count.id}`), 'שגיאה בביטול הספירה');
      if (response) {
        onNotify?.(response.data.message, 'success');
        onClosed();
      }
    }
  };

  const { summary } = count;
  const progress = summary.expected > 0 ? summary.found / summary.expected : 0;
  const outcome = lastScan && (OUTCOMES[lastScan.outcome] || OUTCOMES.unknown);

  return (
    <div className="inventory-view">
      <DeleteConfirmDialog
        open={Boolean(confirm)}
        onCancel={() => setConfirm(null)}
        onConfirm={confirmAction}
        title={confirm === 'finish' ? 'סיום ספירה' : 'ביטול ספירה'}
        description={
          confirm === 'finish'
            ? `${summary.pending} פריטים שלא נמצאו יסומנו כחסרים. אחרי הסיום אי אפשר לסרוק בספירה הזו.`
            : 'הספירה וכל הסריקות שלה יימחקו.'
        }
        confirmLabel={confirm === 'finish' ? 'סיים ספירה' : 'בטל ספירה'}
      />

      <section className="table-section inventory-header" aria-labelledby="inventory-count-title">
        <div className="inventory-header-top">
          <div>
            <h2 id="inventory-count-title">{countPlace(count)}</h2>
            <p className="inventory-hint">
              התחילה {formatDateTime(count.startedAt)}
              {count.startedBy ? ` · ${count.startedBy}` : ''}
              {count.finishedAt ? ` · הסתיימה ${formatDateTime(count.finishedAt)}` : ''}
            </p>
          </div>
          <span className={`inventory-status inventory-status-${count.status}`}>
            {open ? 'פתוחה' : 'הסתיימה'}
          </span>
        </div>

        <div className="usage-meter inventory-progress">
          <div
            className="usage-meter-track"
            role="progressbar"
            aria-label="התקדמות הספירה"
            aria-valuemin={0}
            aria-valuemax={summary.expected}
            aria-valuenow={summary.found}
          >
            <div className="usage-meter-fill" style={{ width: `${Math.min(progress, 1) * 100}%` }} />
          </div>
          <span className="usage-meter-text">
            נמצאו {summary.found} מתוך {summary.expected} ({Math.round(progress * 100)}%)
          </span>
        </div>

        <dl className="inventory-summary">
          <div>
            <dt>{open ? 'ממתינים' : 'חסרים'}</dt>
            <dd>{open ? summary.pending : summary.missing}</dd>
          </div>
          <div>
            <dt>במקום אחר מהרשום</dt>
            <dd>{summary.misplaced}</dd>
          </div>
          <div>
            <dt>לא צפויים</dt>
            <dd>{summary.unexpected}</dd>
          </div>
          <div>
            <dt>לא קיימים במערכת</dt>
            <dd>{summary.unknown}</dd>
          </div>
        </dl>

        {canEdit && (
          <form className="inventory-scan" onSubmit={scan}>
            <label htmlFor="inventory-scan-office">
              איפה אני
              {count.office ? (
                <input id="inventory-scan-office" value={`משרד ${count.office}`} readOnly />
              ) : (
                <>
                  <input
                    id="inventory-scan-office"
                    list="inventory-offices"
                    value={office}
                    onChange={(event) => setOffice(event.target.value)}
                    placeholder="מספר משרד"
                    required
                  />
                  <datalist id="inventory-offices">
                    {offices.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </>
              )}
            </label>
            <label htmlFor="inventory-scan-value" className="inventory-scan-value">
              סיריאל או אינוונטר
              <input
                id="inventory-scan-value"
                ref={valueRef}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder="סרוק או הקלד ולחץ Enter"
                autoComplete="off"
                maxLength={100}
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy || !value.trim()}>
              סמן
            </button>
          </form>
        )}

        {lastScan && (
          <p className={`inventory-scan-result inventory-scan-result-${outcome.tone}`} role="status">
            <span aria-hidden="true">{outcome.icon}</span> {lastScan.message}
          </p>
        )}
      </section>

      {toRelocate.length > 0 && (
        <section className="table-section" aria-labelledby="inventory-relocate-title">
          <h2 id="inventory-relocate-title">נמצאו במקום אחר מהרשום ({toRelocate.length})</h2>
          <ul className="dashboard-list">
            {toRelocate.map((item) => (
              <li key={item.id} className="inventory-item">
                <ItemText item={item} />
                <span className="inventory-item-meta">
                  {registeredText(item)} · נמצא במשרד {item.foundOffice}
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => applyLocation(item)}
                  >
                    עדכן למשרד {item.foundOffice}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!open && (
        <section className="table-section" aria-labelledby="inventory-missing-title">
          <h2 id="inventory-missing-title">חסרים ({missingItems.length})</h2>
          {missingItems.length === 0 ? (
            <StatusMessage>כל הציוד הצפוי נמצא.</StatusMessage>
          ) : (
            <ul className="dashboard-list">
              {missingItems.map((item) => (
                <li key={item.id} className="inventory-item">
                  <ItemText item={item} />
                  <span className="inventory-item-meta">{registeredText(item)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="table-section" aria-labelledby="inventory-expected-title">
        <h2 id="inventory-expected-title">ציוד צפוי ({expectedItems.length})</h2>
        {groups.map(([groupOffice, items]) => (
          <div key={groupOffice} className="inventory-office">
            <h3>
              משרד {groupOffice}
              <span className="inventory-office-count">
                {items.filter((item) => item.result === 'found').length} / {items.length}
              </span>
            </h3>
            <ul className="dashboard-list">
              {items.map((item) => (
                <li key={item.id} className="inventory-item">
                  {canEdit ? (
                    <label className="inventory-check">
                      <input
                        type="checkbox"
                        checked={item.result === 'found'}
                        disabled={busy}
                        onChange={() => toggleFound(item)}
                      />
                      <ItemText item={item} />
                    </label>
                  ) : (
                    <ItemText item={item} />
                  )}
                  <StateChip item={item} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {extraItems.length > 0 && (
        <section className="table-section" aria-labelledby="inventory-extra-title">
          <h2 id="inventory-extra-title">נסרקו ולא היו צפויים ({extraItems.length})</h2>
          <ul className="dashboard-list">
            {extraItems.map((item) => (
              <li key={item.id} className="inventory-item">
                <ItemText item={item} />
                <span className="inventory-item-meta">
                  {item.result === 'unknown' ? 'לא קיים במערכת' : registeredText(item)} · נסרק במשרד{' '}
                  {item.foundOffice || '-'}
                </span>
                <StateChip item={item} />
                {canEdit && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => removeExtra(item)}
                    aria-label={`הסר סריקה ${item.scannedValue || itemTitle(item)}`}
                  >
                    הסר
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {canEdit && (
        <div className="inventory-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setConfirm('cancel')} disabled={busy}>
            בטל ספירה
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setConfirm('finish')} disabled={busy}>
            סיים ספירה
          </button>
        </div>
      )}
    </div>
  );
}

export default InventoryCountView;
