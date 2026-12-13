import { useEffect, useRef, useState } from 'react';
import StatusMessage from './StatusMessage';
import { formatIsoDate } from '../purchaseFormat';

export const LENOVO_WARRANTY_LOOKUP_URL = 'https://support.lenovo.com/il/en/warranty-lookup';

const actionLabels = {
  update: ['עדכון', 'history-action-update'],
  unchanged: ['ללא שינוי', 'import-action-unchanged'],
  merged: ['אוחד', 'import-action-unchanged'],
  not_found: ['לא נמצא', 'history-action-delete'],
  invalid: ['שגיאה', 'history-action-delete'],
  empty: ['ללא נתונים', 'history-action-delete'],
};

const SKIPPED = ['not_found', 'invalid', 'empty'];

const DATE_ORDER_OPTIONS = [
  ['auto', 'זיהוי אוטומטי'],
  ['dmy', 'יום/חודש/שנה'],
  ['mdy', 'חודש/יום/שנה (אמריקאי)'],
];

const dateOrderLabel = { dmy: 'יום/חודש/שנה', mdy: 'חודש/יום/שנה' };

const errorText = (err) => err.response?.data?.error || err.message;

// Error text of a request made with responseType 'blob'.
const blobErrorText = async (err) => {
  const data = err.response?.data;
  if (data instanceof Blob) {
    try {
      return JSON.parse(await data.text()).error || err.message;
    } catch (parseError) {
      return err.message;
    }
  }
  return errorText(err);
};

const DATE_FIELDS = ['purchase_date', 'warranty_until'];

const changeValue = (field, value) =>
  value ? (DATE_FIELDS.includes(field) ? formatIsoDate(value) : value) : '-';

const changeText = (change) =>
  `${change.label}: ${changeValue(change.field, change.old)} ← ${changeValue(change.field, change.new)}`;

// Fills purchase date / warranty / supplier of existing items from Excel: our own file, or a
// manufacturer's warranty report (Lenovo's bulk warranty lookup). Two steps: preview, then
// apply. Rows with a problem are skipped and listed; empty cells keep stored values.
function PurchaseImportDialog({ api, open, onClose, onImported, onRequestError }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dateOrder, setDateOrder] = useState('auto');
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setFile(null);
    setPreview(null);
    setError('');
    setDateOrder('auto');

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

  const upload = async (selected, { apply = false, order = dateOrder } = {}) =>
    api.post('/equipment/purchase-import', await selected.arrayBuffer(), {
      params: { ...(apply ? { apply: 1 } : {}), ...(order !== 'auto' ? { dateOrder: order } : {}) },
      headers: { 'Content-Type': 'application/octet-stream' },
    });

  const run = async (request, toText = errorText) => {
    try {
      setBusy(true);
      setError('');
      return await request();
    } catch (err) {
      if (err.response?.status === 401) onRequestError(err, 'שגיאה');
      else setError(await toText(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const loadPreview = async (selected, order) => {
    setPreview(null);
    if (!selected) return;
    const response = await run(() => upload(selected, { order }));
    if (response) setPreview(response.data);
  };

  const handleFileChange = (event) => {
    const selected = event.target.files?.[0] || null;
    event.target.value = '';
    setFile(selected);
    loadPreview(selected, dateOrder);
  };

  const handleDateOrderChange = (event) => {
    setDateOrder(event.target.value);
    loadPreview(file, event.target.value);
  };

  const handleApply = async () => {
    const response = await run(() => upload(file, { apply: true }));
    if (response) onImported(response.data.message);
  };

  const downloadLenovoList = async () => {
    const response = await run(
      () => api.get('/equipment/warranty-lookup-export', { params: { manufacturer: 'lenovo' }, responseType: 'blob' }),
      blobErrorText
    );
    if (!response) return;
    const url = window.URL.createObjectURL(response.data);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lenovo-warranty-lookup-${new Date().toISOString().split('T')[0]}.xlsx`;
    link.click();
    window.URL.revokeObjectURL(url);
  };

  const summary = preview?.summary;
  const skipped = summary ? SKIPPED.reduce((sum, key) => sum + (summary[key] || 0), 0) : 0;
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

        <details className="warranty-lookup-guide">
          <summary>אחריות של מחשבי Lenovo מהאתר של Lenovo</summary>
          <ol>
            <li>
              <button type="button" className="btn btn-secondary" onClick={downloadLenovoList} disabled={busy}>
                הורדת רשימת מחשבי Lenovo לבדיקה
              </button>
              <span>
                רק פריטים בלי תאריך אחריות. בגיליון הראשון יש Serial Number ו-Machine Type; אם Machine
                Type ריק, Lenovo עשויה להחזיר תוצאה ריקה, וכדאי להשלים אותו מהמדבקה של המחשב.
              </span>
            </li>
            <li>
              <span>
                ב
                <a href={LENOVO_WARRANTY_LOOKUP_URL} target="_blank" rel="noreferrer noopener">
                  בדיקת האחריות של Lenovo
                </a>{' '}
                בוחרים בדיקה מרוכזת (Batch), מעתיקים את הרשימה לתבנית שלהם, מעלים ומייצאים את התוצאות
                ל-Excel.
              </span>
            </li>
            <li>
              <span>
                מעלים כאן את קובץ התוצאות. תאריך תחילת האחריות נשמר כתאריך רכישה, ואם יש כמה שורות
                אחריות למחשב, נשמר הסיום המאוחר ביותר.
              </span>
            </li>
          </ol>
        </details>

        <div className="purchase-import-controls">
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            aria-label="בחר קובץ Excel עם תאריכי רכישה"
            onChange={handleFileChange}
            disabled={busy}
          />
          <label htmlFor="purchase-import-date-order">
            פורמט תאריכים
            <select
              id="purchase-import-date-order"
              value={dateOrder}
              onChange={handleDateOrderChange}
              disabled={busy}
            >
              {DATE_ORDER_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {file && <p className="import-file-name">קובץ: {file.name}</p>}
        {busy && <StatusMessage>{preview ? 'מעדכן...' : 'עובד...'}</StatusMessage>}
        {error && (
          <p className="import-dialog-error" role="alert">
            {error}
          </p>
        )}

        {preview && (
          <>
            {preview.dateOrder && (
              <p className={`purchase-import-date-note ${preview.dateOrderSource === 'default' ? 'is-warning' : ''}`}>
                {preview.dateOrderSource === 'file' &&
                  `התאריכים נקראו כ${dateOrderLabel[preview.dateOrder]} (זוהה מהקובץ).`}
                {preview.dateOrderSource === 'chosen' && `התאריכים נקראו כ${dateOrderLabel[preview.dateOrder]}.`}
                {preview.dateOrderSource === 'default' &&
                  'אי אפשר לזהות מהקובץ אם התאריכים הם יום/חודש או חודש/יום, ולכן הם נקראו כיום/חודש. בקובץ באנגלית (למשל מ-Lenovo) כדאי לבחור חודש/יום ולבדוק שוב.'}
              </p>
            )}
            <div className="import-summary" role="status">
              <span className="history-action history-action-update">{summary.update} לעדכון</span>
              <span className="history-action import-action-unchanged">{summary.unchanged} ללא שינוי</span>
              {summary.merged > 0 && (
                <span className="history-action import-action-unchanged">{summary.merged} שורות אוחדו</span>
              )}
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
                      const [label, className] = actionLabels[item.action] || [item.action, ''];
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
                            {item.error || item.note || (
                              <ul className="import-change-list">
                                {item.changes.map((change) => (
                                  <li key={change.field}>{changeText(change)}</li>
                                ))}
                                {item.mergedRows?.length > 0 && (
                                  <li className="import-merged-note">
                                    כולל שורות {item.mergedRows.join(', ')}
                                  </li>
                                )}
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
