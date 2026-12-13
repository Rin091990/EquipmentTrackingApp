import GlobalFeedback from './GlobalFeedback';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import PageHeader from './PageHeader';

function MenuPage({
  notification,
  onCloseNotification,
  deleteCandidateId,
  onCancelDelete,
  onConfirmDelete,
  username,
  role,
  onLogout,
  onSelectSection,
  alertCount = 0,
}) {
  return (
    <div className="app-container">
      <GlobalFeedback notification={notification} onClose={onCloseNotification} />
      <DeleteConfirmDialog
        open={Boolean(deleteCandidateId)}
        onCancel={onCancelDelete}
        onConfirm={onConfirmDelete}
      />
      <PageHeader
        title="מרכז עבודה"
        subtitle="בחר את האזור שבו תרצה לעבוד"
        username={username}
        role={role}
        onLogout={onLogout}
      />

      <section className="section-menu">
        <button type="button" className="section-button" onClick={() => onSelectSection('newEquipment')}>
          ציוד חדש
        </button>
        <button type="button" className="section-button" onClick={() => onSelectSection('buildings')}>
          מבנים
        </button>
        <button type="button" className="section-button" onClick={() => onSelectSection('networkDashboard')}>
          רשת
        </button>
        <button type="button" className="section-button" onClick={() => onSelectSection('inventory')}>
          ספירת מלאי
        </button>
        <button
          type="button"
          className="section-button"
          onClick={() => onSelectSection('equipmentAlerts')}
          aria-label={alertCount > 0 ? `אחריות וגיל ציוד, ${alertCount} התראות` : undefined}
        >
          אחריות וגיל ציוד
          {alertCount > 0 && (
            <span className="section-button-badge" aria-hidden="true">
              {alertCount}
            </span>
          )}
        </button>
        <button type="button" className="section-button" onClick={() => onSelectSection('general')}>
          כללי
        </button>
      </section>
    </div>
  );
}

export default MenuPage;
