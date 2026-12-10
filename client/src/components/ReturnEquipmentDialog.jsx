import { useEffect, useRef, useState } from 'react';
import { equipmentCategoryLabel } from '../constants';

// Employee returns equipment (usually when leaving). All their active items are listed and
// pre-selected; the returned ones become available.
function ReturnEquipmentDialog({ employee, items, onCancel, onConfirm, busy }) {
  const [selectedIds, setSelectedIds] = useState([]);
  const cancelButtonRef = useRef(null);
  const open = Boolean(employee);
  const itemIds = items.map((item) => item.id).join(',');

  useEffect(() => {
    if (!open) return undefined;
    setSelectedIds(itemIds ? itemIds.split(',').map(Number) : []);

    const previousFocus = document.activeElement;
    cancelButtonRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [open, itemIds, onCancel]);

  if (!open) return null;

  const toggle = (id) =>
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );

  return (
    <div className="modal-overlay" role="presentation" onClick={onCancel}>
      <div
        className="network-dialog lifecycle-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="return-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="network-dialog-header">
          <div>
            <h2 id="return-dialog-title">החזרת ציוד · {employee.name}</h2>
            <p>
              הציוד שיוחזר יעבור לרשימת הציוד הפנוי. נקודות בקיר שהיה מחובר אליהן יישארו מוגדרות
              ב-switch, עם הערה מה היה מחובר.
            </p>
          </div>
        </div>

        <fieldset className="lifecycle-items">
          <legend>ציוד פעיל של העובד</legend>
          {items.map((item) => (
            <label key={item.id} className="lifecycle-item">
              <input
                type="checkbox"
                checked={selectedIds.includes(item.id)}
                onChange={() => toggle(item.id)}
              />
              <span>
                <strong>
                  {equipmentCategoryLabel(item.category)} {item.manufacturer} {item.model}
                </strong>
                <span className="lifecycle-item-meta">
                  סיריאל {item.serial_number || '-'} · {item.building || '-'} / משרד {item.office || '-'}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="import-dialog-actions">
          <button ref={cancelButtonRef} type="button" className="btn btn-secondary" onClick={onCancel}>
            ביטול
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onConfirm(selectedIds)}
            disabled={busy || selectedIds.length === 0}
          >
            {busy ? 'מחזיר...' : `החזר ${selectedIds.length} פריטים`}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ReturnEquipmentDialog;
