import { useEffect, useRef, useState } from 'react';
import StatusMessage from './StatusMessage';

const actionLabels = {
  create: 'חדש',
  update: 'עדכון',
  unchanged: 'ללא שינוי',
  error: 'שגיאה',
};

const errorText = (err) => err.response?.data?.error || err.message;

// Two steps: pick a file -> server preview; then apply (one transaction, all or nothing).
function WallPointsImportDialog({ api, networkSwitch, open, onClose, onImported, onRequestError }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setFile(null);
    setPreview(null);
    setError('');
    setShowUnchanged(false);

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

  const upload = async (selected, apply) => {
    const body = await selected.arrayBuffer();
    return api.post(`/switches/${networkSwitch.id}/wall-points/import`, body, {
      params: apply ? { apply: true } : undefined,
      headers: { 'Content-Type': 'application/octet-stream' },
    });
  };

  const handleFileChange = async (e) => {
    const selected = e.target.files?.[0] || null;
    // Reset so picking the same (re-edited) file again fires onChange.
    e.target.value = '';
    setFile(selected);
    setPreview(null);
    setError('');
    if (!selected) return;

    try {
      setBusy(true);
      const response = await upload(selected, false);
      setPreview(response.data);
    } catch (err) {
      if (err.response?.status === 401) {
        onRequestError(err, 'שגיאה');
        return;
      }
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    try {
      setBusy(true);
      const response = await upload(file, true);
      onImported(response.data.points, response.data.message);
    } catch (err) {
      if (err.response?.status === 401) {
        onRequestError(err, 'שגיאה');
        return;
      }
      if (err.response?.data?.rows) setPreview(err.response.data);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const summary = preview?.summary;
  const pendingChanges = summary ? summary.create + summary.update : 0;
  const visibleRows = preview
    ? preview.rows.filter((row) => showUnchanged || row.action !== 'unchanged')
    : [];

  return (
    <div className="modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="network-dialog import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="network-dialog-header">
          <div>
            <h2 id="import-dialog-title">ייבוא נקודות ל-{networkSwitch.name}</h2>
            <p>
              מומלץ להתחיל מקובץ "ייצוא ל-Excel" של ה-switch, לערוך אותו ולהעלות. שורות של פורטים
              פנויים מדולגות, והייבוא לא מוחק נקודות.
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
          aria-label="בחר קובץ Excel לייבוא נקודות"
          onChange={handleFileChange}
          disabled={busy}
        />
        {file && <p className="import-file-name">קובץ: {file.name}</p>}

        {busy && <StatusMessage>{preview ? 'מייבא...' : 'בודק את הקובץ...'}</StatusMessage>}

        {error && (
          <p className="import-dialog-error" role="alert">
            {error}
          </p>
        )}

        {preview && (
          <>
            <div className="import-summary" role="status">
              <span className="history-action history-action-create">{summary.create} חדשות</span>
              <span className="history-action history-action-update">{summary.update} עדכונים</span>
              <span className="history-action import-action-unchanged">
                {summary.unchanged} ללא שינוי
              </span>
              {summary.error > 0 && (
                <span className="history-action history-action-delete">{summary.error} שגיאות</span>
              )}
              {summary.unchanged > 0 && (
                <label className="import-show-unchanged">
                  <input
                    type="checkbox"
                    checked={showUnchanged}
                    onChange={(e) => setShowUnchanged(e.target.checked)}
                  />
                  הצג גם ללא שינוי
                </label>
              )}
            </div>

            {visibleRows.length > 0 && (
              <div className="table-wrapper import-table-wrapper">
                <table className="import-table">
                  <thead>
                    <tr>
                      <th scope="col">שורה</th>
                      <th scope="col">פורט</th>
                      <th scope="col">נקודה</th>
                      <th scope="col">סטטוס</th>
                      <th scope="col">פירוט</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr key={row.rowNumber} className={row.action === 'error' ? 'import-row-error' : undefined}>
                        <td>{row.rowNumber}</td>
                        <td>{row.port ?? '-'}</td>
                        <td>{row.label || '-'}</td>
                        <td>
                          <span
                            className={`history-action ${
                              row.action === 'error'
                                ? 'history-action-delete'
                                : row.action === 'unchanged'
                                  ? 'import-action-unchanged'
                                  : `history-action-${row.action}`
                            }`}
                          >
                            {actionLabels[row.action]}
                          </span>
                        </td>
                        <td className="import-details">
                          {row.error ||
                            row.changes
                              .filter((change) => row.action === 'update' || change.field !== 'port_number')
                              .map((change) =>
                                row.action === 'create'
                                  ? `${change.label}: ${change.new}`
                                  : `${change.label}: ${change.old ?? '-'} ← ${change.new ?? '-'}`
                              )
                              .join(' · ')}
                        </td>
                      </tr>
                    ))}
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
                disabled={busy || summary.error > 0 || pendingChanges === 0}
                title={
                  summary.error > 0
                    ? 'יש לתקן את השגיאות בקובץ ולהעלות שוב'
                    : pendingChanges === 0
                      ? 'אין שינויים לשמירה'
                      : undefined
                }
              >
                שמור {pendingChanges} שינויים
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default WallPointsImportDialog;
