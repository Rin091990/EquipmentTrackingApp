import { useEffect, useRef } from 'react';

function NetworkPointDialog({ point, onClose }) {
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (!point) return undefined;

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
  }, [point, onClose]);

  if (!point) return null;

  const pointDetails = [
    ['נקודה בקיר', point.point_label],
    ['משרד', point.office],
    ['עובד', point.employee_name],
    ['דוא"ל', point.employee_email],
    ['הערות', point.notes],
  ];

  const switchDetails = [
    ['פורט', point.port_number],
    ['שם Switch', point.switch_name],
    ['חברה', point.switch_manufacturer],
    ['כתובת IP', point.switch_ip, 'ltr'],
    ['כתובת MAC', point.switch_mac, 'ltr'],
    ['POE', point.switch_poe_ports ? `${point.switch_poe_ports} פורטים` : null],
    ['מספר פורטים', point.switch_port_count],
    ['מיקום', point.switch_location],
  ];

  const renderList = (items) => (
    <dl className="network-dialog-list">
      {items.map(([label, value, dir]) => (
        <div className="network-dialog-row" key={label}>
          <dt>{label}</dt>
          <dd dir={value ? dir : undefined}>{value ?? '-'}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <div className="modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="network-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="network-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="network-dialog-header">
          <div>
            <h2 id="network-dialog-title">נקודה {point.point_label}</h2>
            <p>
              פורט {point.port_number} ב-{point.switch_name}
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

        <h3>נקודה בקיר</h3>
        {renderList(pointDetails)}

        <h3>Switch</h3>
        {renderList(switchDetails)}
      </div>
    </div>
  );
}

export default NetworkPointDialog;
