import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import StatusBadge from './StatusBadge';
import NetworkPointDialog from './NetworkPointDialog';
import ReturnEquipmentDialog from './ReturnEquipmentDialog';
import AssignEquipmentDialog from './AssignEquipmentDialog';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import PurchaseInfoDialog from './PurchaseInfoDialog';
import { normalizeEquipmentStatus } from '../constants';
import { ageText, formatIsoDate, warrantyState } from '../purchaseFormat';

const clean = (value) => String(value ?? '').trim();
const sameEmployee = (a, b) => clean(a.name) === clean(b.name) && clean(a.email) === clean(b.email);

// Words in a wall point's notes that tie it to an equipment category.
const categoryNoteWords = {
  computer: ['מחשב'],
  phone: ['פלאפון', 'טלפון'],
};

// Points linked directly to this equipment win. Otherwise (points linked only to the
// employee) prefer the ones whose notes mention this equipment's category.
function pickRelevantPoints(points, category) {
  const direct = points.filter((point) => point.direct);
  if (direct.length > 0) return direct;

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
    </div>
  ));
}

export const LENOVO_SERIAL_LOOKUP_URL = 'https://pcsupport.lenovo.com/il/he/warranty-lookup#/';

export const isLenovo = (manufacturer) => /lenovo/i.test(String(manufacturer || ''));

// Copies text without waiting: navigator.clipboard where available (secure context), else
// the older execCommand route (the app is also opened over plain http on the network).
const copyText = (text) => {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true, () => false);
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch (err) {
    copied = false;
  }
  area.remove();
  return Promise.resolve(copied);
};

// Explains what the serial button did, centered over the page. Closing it (×, the button,
// Escape or a click outside) opens Lenovo's lookup in a new tab: every one of those is a
// user action, so the browser does not block the tab as a pop-up.
function SerialLookupDialog({ serial, copied, onClose }) {
  const openButtonRef = useRef(null);

  useEffect(() => {
    const previousFocus = document.activeElement;
    openButtonRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [onClose]);

  const title = copied ? 'הסיריאל הועתק' : 'הסיריאל לא הועתק';

  return createPortal(
    <div className="modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="network-dialog serial-lookup-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="serial-lookup-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="network-dialog-header">
          <h2 id="serial-lookup-dialog-title">{title}</h2>
          <button
            type="button"
            className="details-panel-close"
            onClick={onClose}
            aria-label="סגור ופתח את בדיקת האחריות של Lenovo"
          >
            ×
          </button>
        </div>
        {copied ? (
          <p>
            הסיריאל <bdi className="serial-lookup-serial">{serial}</bdi> הועתק. כשתסגור את החלונית, ייפתח
            בכרטיסייה חדשה דף בדיקת האחריות של Lenovo. שם לוחצים על שורת החיפוש ומדביקים עם{' '}
            <bdi dir="ltr">
              <kbd>Ctrl</kbd>+<kbd>V</kbd>
            </bdi>
            .
          </p>
        ) : (
          <p>
            הדפדפן לא איפשר להעתיק את הסיריאל. כשתסגור את החלונית, ייפתח בכרטיסייה חדשה דף בדיקת
            האחריות של Lenovo, ושם מקלידים את הסיריאל:{' '}
            <bdi className="serial-lookup-serial">{serial}</bdi>
          </p>
        )}
        <div className="serial-lookup-actions">
          <button ref={openButtonRef} type="button" className="btn btn-primary" onClick={onClose}>
            מעבר ל-Lenovo
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// A Lenovo serial: copies it, explains what to do, and opens Lenovo's warranty lookup when
// the explanation is closed. There it is pasted with Ctrl+V; a page on another site cannot
// be filled in from here.
function LenovoSerialButton({ serial }) {
  const [copied, setCopied] = useState(null);

  const handleClick = () => {
    // Copied in the click itself, while this page has focus.
    copyText(serial).then(setCopied);
  };

  const closeAndOpen = useCallback(() => {
    setCopied(null);
    window.open(LENOVO_SERIAL_LOOKUP_URL, '_blank', 'noopener,noreferrer');
  }, []);

  return (
    <>
      <button
        type="button"
        className="network-point-button"
        onClick={handleClick}
        aria-haspopup="dialog"
        title="העתקת הסיריאל ובדיקת האחריות באתר של Lenovo"
      >
        {serial}
      </button>
      <span className="serial-lookup-hint">↗ בדיקת אחריות ב-Lenovo</span>
      {copied !== null && <SerialLookupDialog serial={serial} copied={copied} onClose={closeAndOpen} />}
    </>
  );
}

function WarrantyText({ warrantyUntil }) {
  const state = warrantyState(warrantyUntil);
  if (state.tone === 'none') return '-';
  const icon = state.tone === 'good' ? '✓' : '⚠';
  return (
    <span className={`warranty-badge warranty-badge-${state.tone}`}>
      <span aria-hidden="true">{icon}</span> {state.text}
    </span>
  );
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
  allRows = [],
  onEquipmentChanged,
  onRequestError,
}) {
  const [networkPoints, setNetworkPoints] = useState(null);
  const [lifecycleDialog, setLifecycleDialog] = useState(null); // 'return' | 'assign' | 'scrap' | 'purchase'
  const [busy, setBusy] = useState(false);
  const closeLifecycleDialog = useCallback(() => setLifecycleDialog(null), []);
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

  // Employees with active equipment, for the assign form (latest location per employee).
  const knownEmployees = useMemo(() => {
    const employees = new Map();
    allRows
      .filter((row) => normalizeEquipmentStatus(row.status) === 'active' && clean(row.name))
      .forEach((row) => {
        const key = `${clean(row.name)}|${clean(row.email)}`;
        if (!employees.has(key)) {
          employees.set(key, {
            name: clean(row.name),
            email: clean(row.email),
            building: clean(row.building),
            office: clean(row.office),
          });
        }
      });
    return [...employees.values()].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  }, [allRows]);

  if (!detailsRow) return null;

  const status = normalizeEquipmentStatus(detailsRow.status);
  const employeeItems =
    status === 'active'
      ? allRows.filter(
          (row) => normalizeEquipmentStatus(row.status) === 'active' && sameEmployee(row, detailsRow)
        )
      : [];

  const runLifecycleAction = async (request, prefix) => {
    try {
      setBusy(true);
      const response = await request();
      setLifecycleDialog(null);
      await onEquipmentChanged(response.data.message, response.data.row || null);
    } catch (err) {
      onRequestError(err, prefix);
    } finally {
      setBusy(false);
    }
  };

  const returnEquipment = (ids) =>
    runLifecycleAction(() => api.post('/equipment/return', { ids }), 'שגיאה בהחזרת ציוד');

  const assignEquipment = (form) =>
    runLifecycleAction(
      () => api.post(`/equipment/${detailsRow.id}/assign`, form),
      'שגיאה בשיוך הציוד'
    );

  const scrapEquipment = () =>
    runLifecycleAction(() => api.post(`/equipment/${detailsRow.id}/scrap`), 'שגיאה בגריטה');

  const savePurchaseInfo = (form) =>
    runLifecycleAction(
      () => api.patch(`/equipment/${detailsRow.id}/purchase`, form),
      'שגיאה בשמירת פרטי הרכישה'
    );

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
    isLenovo(detailsRow.manufacturer) && clean(detailsRow.serial_number)
      ? [
          'סיריאל',
          <LenovoSerialButton serial={clean(detailsRow.serial_number)} />,
          'details-item-clickable details-item-wide',
        ]
      : ['סיריאל', detailsRow.serial_number],
    ['אינוונטר', detailsRow.category === 'computer' ? detailsRow.inventory_serial : '-'],
    ['תאריך', detailsRow.created_at ? new Date(detailsRow.created_at).toLocaleDateString('he-IL') : '-'],
    [
      'תאריך רכישה',
      detailsRow.purchase_date
        ? `${formatIsoDate(detailsRow.purchase_date)} (${ageText(detailsRow.purchase_date)})`
        : '-',
      'details-item-wide',
    ],
    ['אחריות', <WarrantyText warrantyUntil={detailsRow.warranty_until} />, 'details-item-wide'],
    ['ספק', detailsRow.supplier],
  ];

  return (
    <aside className="details-panel" aria-label="פרטי ציוד">
      <NetworkPointDialog point={openPoint} onClose={closePointDialog} />
      {isAdmin && (
        <>
          <ReturnEquipmentDialog
            employee={lifecycleDialog === 'return' ? detailsRow : null}
            items={employeeItems}
            onCancel={closeLifecycleDialog}
            onConfirm={returnEquipment}
            busy={busy}
          />
          <AssignEquipmentDialog
            item={lifecycleDialog === 'assign' ? detailsRow : null}
            employees={knownEmployees}
            onCancel={closeLifecycleDialog}
            onConfirm={assignEquipment}
            busy={busy}
          />
          <DeleteConfirmDialog
            open={lifecycleDialog === 'scrap'}
            title="סימון כגרוט"
            description={`לסמן את ${detailsRow.manufacturer || ''} ${detailsRow.model || ''} (סיריאל ${
              detailsRow.serial_number || '-'
            }) כגרוט?`}
            confirmLabel="סמן כגרוט"
            onCancel={closeLifecycleDialog}
            onConfirm={scrapEquipment}
          />
          <PurchaseInfoDialog
            item={lifecycleDialog === 'purchase' ? detailsRow : null}
            onCancel={closeLifecycleDialog}
            onConfirm={savePurchaseInfo}
            busy={busy}
          />
        </>
      )}
      <div className="details-panel-header">
        <div>
          <h3>פרטי ציוד</h3>
          <p>{status === 'available' ? 'ציוד פנוי · ממתין לשיוך' : detailsRow.name || '-'}</p>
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
        {detailItems.map(([label, value, className]) => (
          <div className={`details-item ${className || ''}`} key={label}>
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
            ) : status === 'available' ? (
              <>
                <button type="button" className="btn btn-confirm" onClick={() => setLifecycleDialog('assign')}>
                  שיוך לעובד
                </button>
                <button type="button" className="btn btn-delete" onClick={() => setLifecycleDialog('scrap')}>
                  סמן כגרוט
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-edit" onClick={() => onStartEdit(detailsRow)}>
                  עריכה
                </button>
                {status === 'active' && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setLifecycleDialog('return')}
                    title="העובד מחזיר ציוד (למשל בעזיבה). הציוד יעבור לציוד הפנוי"
                  >
                    החזרת ציוד
                  </button>
                )}
                <button type="button" className="btn btn-delete" onClick={() => onDelete(detailsRow.id)}>
                  מחק
                </button>
              </>
            )}
          </>
        )}
        {isAdmin && !isDetailsEditing && (
          <button type="button" className="btn btn-secondary" onClick={() => setLifecycleDialog('purchase')}>
            פרטי רכישה
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={() => onOpenHistory(detailsRow)}>
          היסטוריה
        </button>
        {status !== 'available' && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onExportEmployee(detailsRow)}
          >
            טופס ציוד לעובד
          </button>
        )}
      </div>
    </aside>
  );
}

export default DetailsPanel;
