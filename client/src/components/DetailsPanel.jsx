import { useCallback, useEffect, useState } from 'react';
import StatusBadge from './StatusBadge';
import NetworkPointDialog from './NetworkPointDialog';

// Words in a wall point's notes that tie it to an equipment category.
const categoryNoteWords = {
  computer: ['מחשב'],
  phone: ['פלאפון', 'טלפון'],
};

// When the employee has several points (e.g. computer and phone), prefer the ones whose
// notes mention this equipment's category; otherwise show all of them.
function pickRelevantPoints(points, category) {
  const words = categoryNoteWords[category] || [];
  const matching = points.filter((point) =>
    words.some((word) => String(point.notes || '').includes(word))
  );
  return matching.length > 0 ? matching : points;
}

function NetworkPointTiles({ points, onOpen }) {
  if (points === null) {
    return (
      <div className="details-item details-item-network">
        <dt>נקודה בקיר</dt>
        <dd>טוען...</dd>
      </div>
    );
  }

  if (points.length === 0) {
    return (
      <div className="details-item details-item-network details-item-network-empty">
        <dt>נקודה בקיר</dt>
        <dd>לא משויך</dd>
      </div>
    );
  }

  return points.map((point) => (
    <div className="details-item details-item-network details-item-clickable" key={point.id}>
      <dt>נקודה בקיר</dt>
      <dd>
        <button
          type="button"
          className="network-point-button"
          onClick={() => onOpen(point)}
          aria-haspopup="dialog"
          title="הצג את כל פרטי הנקודה"
        >
          {point.point_label}
        </button>
      </dd>
      <span className="details-item-sub">
        פורט {point.port_number} · {point.switch_name}
      </span>
    </div>
  ));
}

function DetailsPanel({
  detailsRow,
  isAdmin,
  editingId,
  editForm,
  onEditChange,
  onClose,
  onSaveEdit,
  onCancelEdit,
  onStartEdit,
  onDelete,
  onOpenHistory,
  onExportEmployee,
  api,
}) {
  const [networkPoints, setNetworkPoints] = useState(null);
  const [openPoint, setOpenPoint] = useState(null);
  const closePointDialog = useCallback(() => setOpenPoint(null), []);
  const rowId = detailsRow?.id;

  useEffect(() => {
    if (!rowId || !api) return undefined;

    let cancelled = false;
    setNetworkPoints(null);
    setOpenPoint(null);
    api
      .get(`/equipment/${rowId}/wall-points`)
      .then((response) => {
        if (!cancelled) setNetworkPoints(response.data);
      })
      .catch(() => {
        if (!cancelled) setNetworkPoints([]);
      });

    return () => {
      cancelled = true;
    };
    // Refetch when the fields the link depends on are edited.
  }, [api, rowId, detailsRow?.name, detailsRow?.email, detailsRow?.building, detailsRow?.office]);

  if (!detailsRow) return null;

  const isDetailsEditing = editingId === detailsRow.id;
  const detailItems = [
    ['סטטוס', <StatusBadge status={detailsRow.status} />],
    ['מבנה', detailsRow.building],
    ['משרד', detailsRow.office],
    ['קטגוריה', detailsRow.category === 'computer' ? 'מחשב' : 'פלאפון'],
    ['יצרן', detailsRow.manufacturer],
    ['דגם', detailsRow.model],
    ['צבע', detailsRow.color],
    ['אחסון', detailsRow.storage],
    ['סיריאל', detailsRow.serial_number],
    ['אינוונטר', detailsRow.category === 'computer' ? detailsRow.inventory_serial : '-'],
    ['תאריך', detailsRow.created_at ? new Date(detailsRow.created_at).toLocaleDateString('he-IL') : '-'],
  ];

  return (
    <aside className="details-panel" aria-label="פרטי ציוד">
      <NetworkPointDialog point={openPoint} onClose={closePointDialog} />
      <div className="details-panel-header">
        <div>
          <h3>פרטי ציוד</h3>
          <p>{detailsRow.name || '-'}</p>
        </div>
        <button
          type="button"
          className="details-panel-close"
          onClick={onClose}
          aria-label="סגור פרטי ציוד"
        >
          ×
        </button>
      </div>

      <dl className="details-list">
        {detailItems.map(([label, value]) => (
          <div className="details-item" key={label}>
            <dt>{label}</dt>
            <dd>{value || '-'}</dd>
          </div>
        ))}
        {api && (
          <NetworkPointTiles
            points={networkPoints && pickRelevantPoints(networkPoints, detailsRow.category)}
            onOpen={setOpenPoint}
          />
        )}
      </dl>

      {isAdmin && isDetailsEditing && (
        <div className="details-edit-panel">
          <h4>עריכת פרטי שיוך</h4>
          <label htmlFor="edit-name">
            שם עובד
            <input
              id="edit-name"
              type="text"
              name="name"
              value={editForm.name}
              onChange={onEditChange}
            />
          </label>
          <label htmlFor="edit-email">
            דוא"ל
            <input
              id="edit-email"
              type="email"
              name="email"
              value={editForm.email}
              onChange={onEditChange}
            />
          </label>
          <label htmlFor="edit-building">
            מבנה
            <input
              id="edit-building"
              type="text"
              name="building"
              value={editForm.building}
              onChange={onEditChange}
            />
          </label>
          <label htmlFor="edit-office">
            משרד
            <input
              id="edit-office"
              type="text"
              name="office"
              value={editForm.office}
              onChange={onEditChange}
            />
          </label>
          <label htmlFor="edit-status">
            סטטוס
            <select id="edit-status" name="status" value={editForm.status} onChange={onEditChange}>
              <option value="active">פעיל</option>
              <option value="scrapped">נגרט</option>
            </select>
          </label>
        </div>
      )}

      <div className="details-panel-actions">
        {isAdmin && (
          <>
            {isDetailsEditing ? (
              <>
                <button type="button" className="btn btn-confirm" onClick={() => onSaveEdit(detailsRow.id)}>
                  אישור
                </button>
                <button type="button" className="btn btn-secondary" onClick={onCancelEdit}>
                  ביטול
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-edit" onClick={() => onStartEdit(detailsRow)}>
                  עריכה
                </button>
                <button type="button" className="btn btn-delete" onClick={() => onDelete(detailsRow.id)}>
                  מחק
                </button>
              </>
            )}
          </>
        )}
        <button type="button" className="btn btn-secondary" onClick={() => onOpenHistory(detailsRow)}>
          היסטוריה
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => onExportEmployee(detailsRow)}
        >
          טופס ציוד לעובד
        </button>
      </div>
    </aside>
  );
}

export default DetailsPanel;
