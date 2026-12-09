import { useEffect, useRef, useState } from 'react';
import StatusMessage from './StatusMessage';

const actionLabels = {
  create: 'נוסף',
  update: 'עודכן',
  delete: 'נמחק',
};

const formatDate = (value) =>
  new Date(value).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });

function entryTitle(entry, scope) {
  if (entry.entity_type === 'switch') return `Switch ${entry.switch_name || ''}`.trim();
  const point = `נקודה ${entry.point_label || ''}`.trim();
  // Inside one switch the switch name is implied; building-wide it is not.
  return scope === 'building' && entry.switch_name ? `${point} · ${entry.switch_name}` : point;
}

function ChangeLine({ change, action }) {
  if (action === 'create') {
    return (
      <li>
        <span className="history-change-label">{change.label}:</span> {change.new}
      </li>
    );
  }

  if (action === 'delete') {
    return (
      <li>
        <span className="history-change-label">{change.label}:</span>{' '}
        <span className="history-change-old">{change.old}</span>
      </li>
    );
  }

  return (
    <li>
      <span className="history-change-label">{change.label}:</span>{' '}
      <span className="history-change-old">{change.old ?? '-'}</span>
      <span className="history-change-arrow" aria-label="שונה ל">
        {' ← '}
      </span>
      <span className="history-change-new">{change.new ?? '-'}</span>
    </li>
  );
}

// request: { title, scope: 'building' | 'switch' | 'point', params } or null when closed.
function NetworkHistoryDialog({ api, request, onClose, onRequestError }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (!request) return undefined;

    let cancelled = false;
    setEntries([]);
    setLoading(true);
    api
      .get('/network-history', { params: request.params })
      .then((response) => {
        if (!cancelled) setEntries(response.data);
      })
      .catch((err) => {
        if (!cancelled) onRequestError(err, 'שגיאה בטעינת היסטוריה');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [api, request, onRequestError]);

  useEffect(() => {
    if (!request) return undefined;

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
  }, [request, onClose]);

  if (!request) return null;

  return (
    <div className="modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="network-dialog history-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="network-dialog-header">
          <div>
            <h2 id="history-dialog-title">{request.title}</h2>
            {!loading && <p>{entries.length} שינויים</p>}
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

        {loading ? (
          <StatusMessage>טוען היסטוריה...</StatusMessage>
        ) : entries.length === 0 ? (
          <StatusMessage>עדיין אין שינויים מתועדים.</StatusMessage>
        ) : (
          <ol className="history-list">
            {entries.map((entry) => (
              <li className="history-entry" key={entry.id}>
                <div className="history-entry-header">
                  <span className={`history-action history-action-${entry.action}`}>
                    {actionLabels[entry.action] || entry.action}
                  </span>
                  <strong>{entryTitle(entry, request.scope)}</strong>
                </div>
                <div className="history-entry-meta">
                  {formatDate(entry.created_at)} · {entry.changed_by || '-'}
                </div>
                {entry.changes?.length > 0 && (
                  <ul className="history-changes">
                    {entry.changes.map((change) => (
                      <ChangeLine key={change.field} change={change} action={entry.action} />
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

export default NetworkHistoryDialog;
