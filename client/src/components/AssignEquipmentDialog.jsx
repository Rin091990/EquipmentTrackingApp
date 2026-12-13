import { useEffect, useRef, useState } from 'react';
import { equipmentCategoryLabel } from '../constants';

const emptyAssignForm = { name: '', email: '', building: '', office: '' };

// Assigns an available item to an employee. Picking a known employee fills their details.
function AssignEquipmentDialog({ item, employees, onCancel, onConfirm, busy }) {
  const [form, setForm] = useState(emptyAssignForm);
  const nameInputRef = useRef(null);
  const open = Boolean(item);

  useEffect(() => {
    if (!open) return undefined;
    setForm(emptyAssignForm);

    const previousFocus = document.activeElement;
    nameInputRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [open, onCancel]);

  if (!open) return null;

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((current) => {
      const next = { ...current, [name]: value };
      if (name === 'name') {
        // A known employee name fills in their email and location (still editable).
        const known = employees.find((employee) => employee.name === value.trim());
        if (known) Object.assign(next, { email: known.email, building: known.building, office: known.office });
      }
      return next;
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onConfirm(form);
  };

  const fields = [
    ['name', 'שם עובד', 'text'],
    ['email', 'דוא"ל', 'email'],
    ['building', 'מבנה', 'text'],
    ['office', 'משרד', 'text'],
  ];

  return (
    <div className="modal-overlay" role="presentation" onClick={onCancel}>
      <form
        className="network-dialog lifecycle-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assign-dialog-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="network-dialog-header">
          <div>
            <h2 id="assign-dialog-title">שיוך ציוד לעובד</h2>
            <p>
              {equipmentCategoryLabel(item.category)} {item.manufacturer} {item.model} · סיריאל{' '}
              {item.serial_number || '-'}
            </p>
          </div>
        </div>

        <datalist id="assign-employee-names">
          {employees.map((employee) => (
            <option key={`${employee.name}|${employee.email}`} value={employee.name} />
          ))}
        </datalist>

        <div className="lifecycle-form">
          {fields.map(([name, label, type]) => (
            <label key={name} htmlFor={`assign-${name}`}>
              {label}
              <input
                ref={name === 'name' ? nameInputRef : undefined}
                id={`assign-${name}`}
                name={name}
                type={type}
                list={name === 'name' ? 'assign-employee-names' : undefined}
                value={form[name]}
                onChange={handleChange}
                required
              />
            </label>
          ))}
        </div>

        <div className="import-dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            ביטול
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'משייך...' : 'שייך'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default AssignEquipmentDialog;
