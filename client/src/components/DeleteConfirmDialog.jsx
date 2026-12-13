function DeleteConfirmDialog({
  open,
  onCancel,
  onConfirm,
  title = 'מחיקת רשומה',
  description = 'האם למחוק את הרשומה הזו?',
  confirmLabel = 'מחק',
}) {
  if (!open) return null;

  return (
    <div className="modal-overlay" role="presentation">
      <div
        className="confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-dialog-title"
        aria-describedby="delete-dialog-description"
      >
        <h2 id="delete-dialog-title">{title}</h2>
        <p id="delete-dialog-description">{description}</p>
        <div className="confirm-dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            ביטול
          </button>
          <button type="button" className="btn btn-delete" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default DeleteConfirmDialog;
