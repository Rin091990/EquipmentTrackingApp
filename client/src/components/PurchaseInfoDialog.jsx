import { useEffect, useRef, useState } from 'react';
import { equipmentCategoryLabel } from '../constants';

const toForm = (item) => ({
  purchaseDate: item?.purchase_date || '',
  warrantyUntil: item?.warranty_until || '',
  supplier: item?.supplier || '',
});

// Edits the purchase date, warranty end date and supplier of one item (any status).
function PurchaseInfoDialog({ item, onCancel, onConfirm, busy }) {
  const [form, setForm] = useState(toForm(item));
  const firstInputRef = useRef(null);
  const open = Boolean(item);

  useEffect(() => {
    if (!open) return undefined;
    setForm(toForm(item));

    const previousFocus = document.activeElement;
    firstInputRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
    // Reset only when the dialog opens for an item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id, onCancel]);

  if (!open) return null;

  const handleChange = (event) => {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
  };

  const orderError =
    form.purchaseDate && form.warrantyUntil && form.warrantyUntil < form.purchaseDate
      ? 'תאריך סיום האחריות מוקדם מתאריך הרכישה'
      : '';

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!orderError) onConfirm(form);
  };

  return (
    <div className="modal-overlay" role="presentation" onClick={onCancel}>
      <form
        className="network-dialog lifecycle-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="purchase-dialog-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="network-dialog-header">
          <div>
            <h2 id="purchase-dialog-title">פרטי רכישה</h2>
            <p>
              {equipmentCategoryLabel(item.category)} {item.manufacturer} {item.model} · סיריאל{' '}
              {item.serial_number || '-'}
            </p>
          </div>
        </div>

        <div className="lifecycle-form">
          <label htmlFor="purchase-date">
            תאריך רכישה
            <input
              ref={firstInputRef}
              id="purchase-date"
              name="purchaseDate"
              type="date"
              value={form.purchaseDate}
              onChange={handleChange}
            />
          </label>
          <label htmlFor="purchase-warranty">
            אחריות עד
            <input
              id="purchase-warranty"
              name="warrantyUntil"
              type="date"
              min={form.purchaseDate || undefined}
              value={form.warrantyUntil}
              onChange={handleChange}
            />
          </label>
          <label htmlFor="purchase-supplier" className="lifecycle-form-wide">
            ספק
            <input
              id="purchase-supplier"
              name="supplier"
              type="text"
              maxLength={255}
              value={form.supplier}
              onChange={handleChange}
            />
          </label>
        </div>

        {orderError && (
          <p className="import-dialog-error" role="alert">
            {orderError}
          </p>
        )}

        <div className="import-dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            ביטול
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || Boolean(orderError)}>
            {busy ? 'שומר...' : 'שמור'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default PurchaseInfoDialog;
