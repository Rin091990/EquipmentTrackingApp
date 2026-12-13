import { useCallback, useEffect, useState } from 'react';
import { equipmentCategoryLabel } from '../constants';
import StatusMessage from './StatusMessage';

const candidateText = (point) =>
  [
    `נקודה ${point.pointLabel}`,
    `${point.switchName} פורט ${point.port}`,
    point.notes,
    point.suggested ? 'מומלץ' : null,
  ]
    .filter(Boolean)
    .join(' · ');

const itemTitle = (item) =>
  [equipmentCategoryLabel(item.category), item.manufacturer, item.model].filter(Boolean).join(' ');

function PendingItem({ item, isAdmin, busy, onLink, onOpen }) {
  const [chosenId, setChosenId] = useState(null);
  // After a reload the chosen point may have been taken; fall back to the first candidate.
  const pointId = item.candidates.some((point) => point.id === chosenId)
    ? chosenId
    : item.candidates[0]?.id ?? '';
  const title = itemTitle(item);

  return (
    <li className="pending-item">
      <div className="pending-item-text">
        <strong>
          {title} · {item.name || 'ללא עובד'}
        </strong>
        <span className="network-search-meta">
          <span>
            מבנה {item.building} / משרד {item.office}
          </span>
          <span>סיריאל {item.serialNumber || '-'}</span>
        </span>
      </div>

      {item.candidates.length === 0 ? (
        <div className="pending-item-actions">
          <span className="pending-item-empty">אין נקודה פנויה במשרד {item.office}</span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onOpen({ building: item.building })}
          >
            למבנה
          </button>
        </div>
      ) : isAdmin ? (
        <div className="pending-item-actions">
          <select
            aria-label={`נקודה עבור ${title} של ${item.name || 'ללא עובד'}`}
            value={pointId}
            onChange={(event) => setChosenId(Number(event.target.value))}
          >
            {item.candidates.map((point) => (
              <option key={point.id} value={point.id}>
                {candidateText(point)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => onLink(pointId, item.equipmentId)}
          >
            {busy ? 'מקשר...' : 'קשר'}
          </button>
        </div>
      ) : (
        <span className="pending-item-empty">
          {item.candidates.length} נקודות פנויות במשרד
        </span>
      )}
    </li>
  );
}

// Equipment that has no wall point yet (for example after an office move), with free points in
// its office to link in one click, and points that were freed and still say what was connected.
function PendingLinksSection({ api, isAdmin, onOpen, onLinked, onNotify, onLogout }) {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      setError('');
      const response = await api.get('/network-pending');
      setPending({
        items: response.data?.items ?? [],
        releasedPoints: response.data?.releasedPoints ?? [],
      });
    } catch (err) {
      if (err.response?.status === 401) {
        onLogout();
        return;
      }
      setError(err.response?.data?.error || err.message);
    }
  }, [api, onLogout]);

  useEffect(() => {
    load();
  }, [load]);

  const link = async (pointId, equipmentId) => {
    try {
      setBusyId(equipmentId);
      const response = await api.post(`/wall-points/${pointId}/link`, { equipmentId });
      onNotify?.(response.data?.message || 'הנקודה קושרה', 'success');
      await load();
      onLinked?.();
    } catch (err) {
      if (err.response?.status === 401) {
        onLogout();
        return;
      }
      onNotify?.('שגיאה בקישור: ' + (err.response?.data?.error || err.message), 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (error) {
    return (
      <section className="table-section">
        <StatusMessage>שגיאה בטעינת הציוד שממתין לנקודה: {error}</StatusMessage>
      </section>
    );
  }
  if (!pending) return null;

  return (
    <div className="dashboard-columns">
      <section className="table-section" aria-labelledby="pending-items-title">
        <h2 id="pending-items-title">מחשבים שממתינים לנקודה בקיר ({pending.items.length})</h2>
        {pending.items.length === 0 ? (
          <StatusMessage>לכל המחשבים במבנים הממופים יש נקודה בקיר.</StatusMessage>
        ) : (
          <>
            {isAdmin && (
              <p className="pending-hint">
                קישור מסיר מהנקודה את ההערה &quot;היה מחובר&quot;, כי היא שוב בשימוש.
              </p>
            )}
            <ul className="dashboard-list">
              {pending.items.map((item) => (
                <PendingItem
                  key={item.equipmentId}
                  item={item}
                  isAdmin={isAdmin}
                  busy={busyId === item.equipmentId}
                  onLink={link}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="table-section" aria-labelledby="released-points-title">
        <h2 id="released-points-title">נקודות שהתפנו ({pending.releasedPoints.length})</h2>
        {pending.releasedPoints.length === 0 ? (
          <StatusMessage>אין נקודות פנויות עם הערה על מה שהיה מחובר.</StatusMessage>
        ) : (
          <ul className="dashboard-list">
            {pending.releasedPoints.map((point) => (
              <li key={point.id}>
                <button
                  type="button"
                  className="network-search-result"
                  onClick={() =>
                    onOpen({ building: point.building, switchId: point.switchId, port: point.port })
                  }
                >
                  <strong>נקודה {point.pointLabel}</strong>
                  <span className="network-search-building">
                    מבנה {point.building} · משרד {point.office || '-'}
                  </span>
                  <span className="network-search-meta">
                    <span>
                      {point.switchName} · פורט {point.port}
                    </span>
                    <span>{point.notes}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default PendingLinksSection;
