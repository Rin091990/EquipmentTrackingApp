import { useEffect, useRef, useState } from 'react';
import StatusMessage from './StatusMessage';
import { formatIsoDate } from '../purchaseFormat';

const actionLabels = {
  update: ['עדכון', 'history-action-update'],
  unchanged: ['ללא שינוי', 'import-action-unchanged'],
  not_found: ['לא נמצא', 'history-action-delete'],
  invalid: ['שגיאה', 'history-action-delete'],
  duplicate: ['כפול', 'history-action-delete'],
};

const SKIPPED = ['not_found', 'invalid', 'duplicate'];

const errorText = (err) => err.response?.data?.error || err.message;

const DATE_FIELDS = ['purchase_date', 'warranty_until'];

const changeValue = (field, value) =>
  value ? (DATE_FIELDS.includes(field) ? formatIsoDate(value) : value) : '-';

const changeText = (change) =>
  `${change.label}: ${changeValue(change.field, change.old)} ← ${changeValue(change.field, change.new)}`;

// Fills purchase date / warranty / supplier of existing items from Excel. Two steps: preview,
// then apply. Rows with a problem are skipped and listed; empty cells keep stored values.
function PurchaseImportDialog({ api, open, onClose, onImported, onRequestError }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setFile(null);
    setPreview(null);
    setError('');

    const previousFocus = document.activeElement;
    closeButtonRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  const upload = async (selected, apply) =>
    api.post('/equipment/purchase-import', await selected.arrayBuffer(), {
      params: apply ? { apply: 1 } : undefined,
      headers: { 'Content-Type': 'application/octet-stream' },
    });

  const run = async (request) => {
    try {
      setBusy(true);
      setError('');
      return await request();
    } catch (err) {
      if (err.response?.status === 401) onRequestError(err, 'שגיאה');
      else setError(errorText(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (event) => {
    const selected = event.target.files?.[0] || null;
    event.target.value = '';
    setFile(selected);
    setPreview(null);
    if (!selected) return;
    const response = await run(() => upload(selected, false));
    if (response) setPreview(response.data);
  };

  const handleApply = async () => {
    const response = await run(() => upload(file, true));
    if (response) onImported(response.data.message);
  };

  const summary = preview?.summary;
  const skipped = summary ? SKIPPED.reduce((sum, key) => sum + summary[key], 0) : 0;
  const rows = preview ? preview.items.filter((item) => item.action !== 'unchanged') : [];

  return (
    <div className="modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="network-dialog import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="purchase-import-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="network-dialog-header">
          <div>
            <h2 id="purchase-import-title">ייבוא תאריכי רכישה ואחריות</h2>
            <p>
              קובץ Excel עם עמודת <strong>סיריאל</strong> או <strong>אינוונטר</strong>, ועמודות{' '}
              <strong>תאריך רכישה</strong>, <strong>אחריות עד</strong> ו/או <strong>ספק</strong>. תא
              ריק לא מוחק ערך קיים. שורות עם בעיה ידולגו.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="details-panel-close"
            onClick={onClose}
            aria-label="סגור"
          >
            ×
          </button>
        </div>

        <input
          type="file"
          accept=".xlsx,.xls"
          aria-label="בחר קובץ Excel עם תאריכי רכישה"
          onChange={handleFileChange}
          disabled={busy}
        />
        {file && <p className="import-file-name">קובץ: {file.name}</p>}
        {busy && <StatusMessage>{preview ? 'מעדכן...' : 'בודק את הקובץ...'}</StatusMessage>}
        {error && (
          <p className="import-dialog-error" role="alert">
            {error}
          </p>
        )}

        {preview && (
          <>
            <div className="import-summary" role="status">
              <span className="history-action history-action-update">{summary.update} לעדכון</span>
              <span className="history-action import-action-unchanged">{summary.unchanged} ללא שינוי</span>
              {skipped > 0 && (
                <span className="history-action history-action-delete">{skipped} ידולגו</span>
              )}
            </div>

            {rows.length > 0 && (
              <div className="table-wrapper import-table-wrapper">
                <table className="import-table purchase-import-table">
                  <thead>
                    <tr>
                      <th scope="col">שורה</th>
                      <th scope="col">סיריאל / אינוונטר</th>
                      <th scope="col">פריט</th>
                      <th scope="col">סטטוס</th>
                      <th scope="col">פירוט</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((item) => {
                      const [label, className] = actionLabels[item.action];
                      return (
                        <tr
                          key={item.rowNumber}
                          className={SKIPPED.includes(item.action) ? 'import-row-error' : undefined}
                        >
                          <td>{item.rowNumber}</td>
                          <td>{item.key || '-'}</td>
                          <td>
                            {item.title || '-'}
                            {item.employee ? ` · ${item.employee}` : ''}
                          </td>
                          <td>
                            <span className={`history-action ${className}`}>{label}</span>
                          </td>
                          <td className="import-details">
                            {item.error || (
                              <ul className="import-change-list">
                                {item.changes.map((change) => (
                                  <li key={change.field}>{changeText(change)}</li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="import-dialog-actions">
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                ביטול
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleApply}
                disabled={busy || summary.update === 0}
                title={summary.update === 0 ? 'אין שינויים לשמירה' : undefined}
              >
                עדכן {summary.update} פריטים
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default PurchaseImportDialog;
