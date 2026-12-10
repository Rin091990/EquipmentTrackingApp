import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import StatusMessage from './StatusMessage';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import WallPointsImportDialog from './WallPointsImportDialog';
import {
  accessoryDeviceKey,
  employeeKey,
  equipmentDeviceKey,
  parseDeviceKey,
  pointDeviceLabel,
} from '../networkDevices';

const emptyPointForm = {
  pointLabel: '',
  office: '',
  portNumber: '',
  notes: '',
  deviceKey: '',
  employeeKey: '',
};

const pointDeviceKey = (point) => {
  if (point.equipment_id) return equipmentDeviceKey(point.equipment_id);
  if (point.accessory_id) return accessoryDeviceKey(point.accessory_id);
  return '';
};

const toForm = (point) => ({
  pointLabel: point.point_label || '',
  office: point.office || '',
  portNumber: String(point.port_number),
  notes: point.notes || '',
  deviceKey: pointDeviceKey(point),
  employeeKey: point.employee_name ? employeeKey(point.employee_name, point.employee_email) : '',
});

const toPayload = ({ employeeKey: key, deviceKey, ...form }) => {
  const [employeeName, employeeEmail] = key ? JSON.parse(key) : ['', ''];
  return { ...form, employeeName, employeeEmail, ...parseDeviceKey(deviceKey) };
};

// Devices (equipment and accessories) registered in the point's office. Devices already on
// another point of this switch are shown but disabled.
function DeviceSelect({ id, value, onChange, devices, office, devicePoints, currentPointId, label }) {
  const officeText = String(office || '').trim();
  const officeDevices = officeText ? devices.filter((device) => device.office === officeText) : [];
  const isMissing = value && !officeDevices.some((device) => device.key === value);

  let placeholder = 'ללא ציוד';
  if (!officeText) placeholder = 'הזן משרד קודם';
  else if (officeDevices.length === 0) placeholder = `אין ציוד במשרד ${officeText}`;

  const renderOption = (device) => {
    const takenBy = devicePoints.get(device.key);
    const takenByOther = takenBy && takenBy.id !== currentPointId;
    const owner = device.ownerName ? ` · ${device.ownerName}` : '';

    return (
      <option key={device.key} value={device.key} disabled={takenByOther}>
        {device.label}
        {owner}
        {takenByOther ? ` (מקושר ל-${takenBy.point_label})` : ''}
      </option>
    );
  };

  const equipment = officeDevices.filter((device) => device.kind === 'equipment');
  const accessories = officeDevices.filter((device) => device.kind === 'accessory');

  return (
    <select
      id={id}
      name="deviceKey"
      value={value}
      onChange={onChange}
      aria-label={label}
      disabled={!officeText && !value}
    >
      <option value="">{placeholder}</option>
      {isMissing && <option value={value}>ציוד מקושר (לא במשרד הזה)</option>}
      {equipment.length > 0 && <optgroup label="ציוד עובדים">{equipment.map(renderOption)}</optgroup>}
      {accessories.length > 0 && (
        <optgroup label="ציוד נלווה">{accessories.map(renderOption)}</optgroup>
      )}
    </select>
  );
}

// Only employees whose equipment is registered in the point's office can be linked.
function EmployeeSelect({ id, value, onChange, employees, office, label, lockedReason }) {
  const officeText = String(office || '').trim();
  const officeEmployees = officeText ? employees.filter((emp) => emp.office === officeText) : [];
  // Keep a previously linked employee visible even if they are no longer in this office.
  const isMissing = value && !officeEmployees.some((emp) => emp.key === value);

  let placeholder = 'ללא עובד';
  if (!officeText) placeholder = 'הזן משרד קודם';
  else if (officeEmployees.length === 0) placeholder = `אין עובדים במשרד ${officeText}`;

  return (
    <select
      id={id}
      name="employeeKey"
      value={value}
      onChange={onChange}
      aria-label={label}
      disabled={Boolean(lockedReason) || (!officeText && !value)}
      title={lockedReason || undefined}
    >
      <option value="">{lockedReason ? 'ללא עובד' : placeholder}</option>
      {isMissing && (
        <option value={value}>
          {JSON.parse(value)[0]}
          {lockedReason ? '' : ' (לא במשרד הזה)'}
        </option>
      )}
      {officeEmployees.map((emp) => (
        <option key={emp.key} value={emp.key}>
          {emp.name}
        </option>
      ))}
    </select>
  );
}

function PortSelect({ id, value, onChange, portCount, usedPorts, currentPointId, label }) {
  const ports = Array.from({ length: portCount }, (_, index) => index + 1);

  return (
    <select id={id} name="portNumber" value={value} onChange={onChange} required aria-label={label}>
      <option value="">בחר פורט</option>
      {ports.map((port) => {
        const owner = usedPorts.get(port);
        const takenByOther = owner && owner.id !== currentPointId;

        return (
          <option key={port} value={port} disabled={takenByOther}>
            {takenByOther ? `פורט ${port} (תפוס: ${owner.point_label})` : `פורט ${port}`}
          </option>
        );
      })}
    </select>
  );
}

function WallPointsPanel({
  api,
  networkSwitch,
  isAdmin,
  onClose,
  onRequestError,
  onNotify,
  onPointCountChange,
  employees = [],
  devices = [],
  onOpenHistory,
  onExport,
  initialPortFilter = null,
}) {
  const [points, setPoints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newPoint, setNewPoint] = useState(emptyPointForm);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(emptyPointForm);
  const [deleteCandidate, setDeleteCandidate] = useState(null);
  const [portFilter, setPortFilter] = useState(initialPortFilter);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const closeImport = useCallback(() => setShowImport(false), []);
  const pointLabelInputRef = useRef(null);

  const switchId = networkSwitch.id;

  useEffect(() => {
    let cancelled = false;

    api
      .get(`/switches/${switchId}/wall-points`)
      .then((response) => {
        if (!cancelled) setPoints(response.data);
      })
      .catch((err) => {
        if (!cancelled) onRequestError(err, 'שגיאה בטעינת נקודות');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [api, switchId, onRequestError]);

  const updatePoints = useCallback((updater) => {
    setPoints((current) => updater(current).sort((a, b) => a.port_number - b.port_number));
  }, []);

  useEffect(() => {
    if (!loading) onPointCountChange(switchId, points.length);
  }, [loading, onPointCountChange, points.length, switchId]);

  const usedPorts = useMemo(
    () => new Map(points.map((point) => [point.port_number, point])),
    [points]
  );

  const ports = useMemo(
    () => Array.from({ length: networkSwitch.port_count }, (_, index) => index + 1),
    [networkSwitch.port_count]
  );

  const devicePoints = useMemo(
    () => new Map(points.map((point) => [pointDeviceKey(point), point]).filter(([key]) => key)),
    [points]
  );

  const findDevice = (key) => devices.find((device) => device.key === key);

  // Equipment (computer / phone) belongs to an employee, so the employee follows it.
  const equipmentLockReason = (form) =>
    findDevice(form.deviceKey)?.kind === 'equipment' ? 'העובד נקבע לפי הציוד שנבחר' : '';

  const applyFieldChange = (current, name, value) => {
    const next = { ...current, [name]: value };

    if (name === 'office') {
      // Changing the office drops a device or employee that is not in the new office.
      const office = value.trim();
      if (current.deviceKey && findDevice(current.deviceKey)?.office !== office) {
        next.deviceKey = '';
      }
      const employeeStillInOffice = employees.some(
        (emp) => emp.key === current.employeeKey && emp.office === office
      );
      if (current.employeeKey && !employeeStillInOffice) next.employeeKey = '';
    }

    if (name === 'deviceKey') {
      const device = findDevice(value);
      if (device?.kind === 'equipment') next.employeeKey = device.ownerKey;
    }

    return next;
  };

  const handleNewPointChange = (e) => {
    const { name, value } = e.target;
    setNewPoint((current) => applyFieldChange(current, name, value));
  };

  const handleEditChange = (e) => {
    const { name, value } = e.target;
    setEditForm((current) => applyFieldChange(current, name, value));
  };

  const closeAddForm = () => {
    setShowAddForm(false);
    setNewPoint(emptyPointForm);
  };

  const handleAddPoint = async (e) => {
    e.preventDefault();

    try {
      const response = await api.post(`/switches/${switchId}/wall-points`, toPayload(newPoint));
      updatePoints((current) => [...current, response.data.row]);
      closeAddForm();
      onNotify('הנקודה נשמרה בהצלחה!', 'success');
    } catch (err) {
      onRequestError(err, 'שגיאה');
    }
  };

  const startEdit = (point) => {
    setEditingId(point.id);
    setEditForm(toForm(point));
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditForm(emptyPointForm);
  };

  const saveEdit = async (pointId) => {
    try {
      const response = await api.put(`/wall-points/${pointId}`, toPayload(editForm));
      updatePoints((current) =>
        current.map((point) => (point.id === pointId ? response.data.row : point))
      );
      cancelEdit();
      onNotify('הנקודה עודכנה בהצלחה!', 'success');
    } catch (err) {
      onRequestError(err, 'שגיאה');
    }
  };

  const confirmDelete = async () => {
    const target = deleteCandidate;
    setDeleteCandidate(null);

    try {
      await api.delete(`/wall-points/${target.id}`);
      updatePoints((current) => current.filter((point) => point.id !== target.id));
      onNotify('הנקודה נמחקה', 'success');
    } catch (err) {
      onRequestError(err, 'שגיאה במחיקה');
    }
  };

  // A filter on a port that no longer has a point (deleted / moved) falls back to showing all.
  const activePortFilter = usedPorts.has(portFilter) ? portFilter : null;
  const visiblePoints = activePortFilter
    ? points.filter((point) => point.port_number === activePortFilter)
    : points;

  const handleImported = (importedPoints, message) => {
    updatePoints(() => [...importedPoints]);
    setShowImport(false);
    setPortFilter(null);
    onNotify(message || 'הייבוא הסתיים בהצלחה', 'success');
  };

  const handlePortClick = (port) => {
    if (usedPorts.has(port)) {
      setPortFilter((current) => (current === port ? null : port));
      return;
    }

    if (!isAdmin) return;
    setPortFilter(null);
    setNewPoint((current) => ({ ...current, portNumber: String(port) }));
    setShowAddForm(true);
    // Focus also when the form is already open and another free port is picked.
    requestAnimationFrame(() => pointLabelInputRef.current?.focus());
  };

  return (
    <div className="wall-points-panel" id="wall-points-panel" aria-labelledby="wall-points-title">
      <DeleteConfirmDialog
        open={Boolean(deleteCandidate)}
        title="מחיקת נקודה"
        description={`למחוק את נקודה ${deleteCandidate?.point_label || ''} (פורט ${
          deleteCandidate?.port_number || ''
        })?`}
        onCancel={() => setDeleteCandidate(null)}
        onConfirm={confirmDelete}
      />
      {isAdmin && (
        <WallPointsImportDialog
          api={api}
          networkSwitch={networkSwitch}
          open={showImport}
          onClose={closeImport}
          onImported={handleImported}
          onRequestError={onRequestError}
        />
      )}

      <div className="wall-points-header">
        <div>
          <h3 id="wall-points-title">נקודות קיר ב-{networkSwitch.name}</h3>
          <p>
            {points.length} מתוך {networkSwitch.port_count} פורטים משויכים
            {[networkSwitch.manufacturer, networkSwitch.ip_address, networkSwitch.location]
              .filter(Boolean)
              .map((detail) => ` · ${detail}`)
              .join('')}
          </p>
        </div>
        <div className="wall-points-header-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onExport({ switchId: networkSwitch.id, name: networkSwitch.name })}
          >
            ייצוא ל-Excel
          </button>
          {isAdmin && (
            <button type="button" className="btn btn-secondary" onClick={() => setShowImport(true)}>
              ייבוא מ-Excel
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() =>
              onOpenHistory({
                title: `היסטוריית ${networkSwitch.name}`,
                scope: 'switch',
                params: { switchId: networkSwitch.id },
              })
            }
          >
            היסטוריה
          </button>
          <button
            type="button"
            className="details-panel-close"
            onClick={onClose}
            aria-label="סגור טבלת נקודות"
          >
            ×
          </button>
        </div>
      </div>

      <div className="port-map" role="group" aria-label="מפת פורטים">
        {ports.map((port) => {
          const owner = usedPorts.get(port);
          const isSelected = !owner && newPoint.portNumber === String(port);
          const isFiltered = activePortFilter === port;

          return (
            <button
              key={port}
              type="button"
              className={`port-cell ${owner ? 'port-cell-used' : ''} ${
                isSelected ? 'port-cell-selected' : ''
              } ${isFiltered ? 'port-cell-filtered' : ''} ${
                activePortFilter && owner && !isFiltered ? 'port-cell-dimmed' : ''
              }`}
              title={
                owner
                  ? `פורט ${port} ← נקודה ${owner.point_label}${
                      owner.office ? ` (משרד ${owner.office})` : ''
                    } · לחיצה מציגה רק את הפורט הזה`
                  : `פורט ${port} פנוי`
              }
              aria-pressed={owner ? isFiltered : undefined}
              onClick={() => handlePortClick(port)}
              disabled={!isAdmin && !owner}
            >
              <span className="port-cell-number">{port}</span>
              {owner && <span className="port-cell-label">{owner.point_label}</span>}
            </button>
          );
        })}
      </div>
      <div className="port-map-legend" aria-hidden="true">
        <span><i className="legend-swatch legend-free" /> פנוי</span>
        <span><i className="legend-swatch legend-used" /> משויך לנקודה</span>
        <span>לחיצה על פורט משויך מציגה רק אותו</span>
        {isAdmin && <span>לחיצה על פורט פנוי פותחת הוספת נקודה</span>}
      </div>

      {isAdmin && showAddForm && (
        <form className="wall-point-form" onSubmit={handleAddPoint} aria-label="הוספת נקודה">
          <div className="form-group">
            <label htmlFor="new-point-label">נקודה בקיר:</label>
            <input
              ref={pointLabelInputRef}
              id="new-point-label"
              name="pointLabel"
              type="text"
              placeholder="למשל 250-1"
              value={newPoint.pointLabel}
              onChange={handleNewPointChange}
              required
            />
          </div>
          <div className="form-group">
            <label htmlFor="new-point-office">משרד:</label>
            <input
              id="new-point-office"
              name="office"
              type="text"
              placeholder="למשל 250"
              value={newPoint.office}
              onChange={handleNewPointChange}
            />
          </div>
          <div className="form-group">
            <label htmlFor="new-point-port">פורט ב-switch:</label>
            <PortSelect
              id="new-point-port"
              value={newPoint.portNumber}
              onChange={handleNewPointChange}
              portCount={networkSwitch.port_count}
              usedPorts={usedPorts}
              currentPointId={null}
            />
          </div>
          <div className="form-group">
            <label htmlFor="new-point-device">ציוד:</label>
            <DeviceSelect
              id="new-point-device"
              value={newPoint.deviceKey}
              onChange={handleNewPointChange}
              devices={devices}
              office={newPoint.office}
              devicePoints={devicePoints}
              currentPointId={null}
            />
          </div>
          <div className="form-group">
            <label htmlFor="new-point-employee">עובד:</label>
            <EmployeeSelect
              id="new-point-employee"
              value={newPoint.employeeKey}
              onChange={handleNewPointChange}
              employees={employees}
              office={newPoint.office}
              lockedReason={equipmentLockReason(newPoint)}
            />
          </div>
          <div className="form-group">
            <label htmlFor="new-point-notes">הערות:</label>
            <input
              id="new-point-notes"
              name="notes"
              type="text"
              placeholder="למשל מדפסת / טלפון"
              value={newPoint.notes}
              onChange={handleNewPointChange}
            />
          </div>
          <div className="wall-point-form-actions">
            <button type="submit" className="btn btn-primary wall-point-submit">
              הוסף נקודה
            </button>
            <button type="button" className="btn btn-secondary" onClick={closeAddForm}>
              ביטול
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <StatusMessage>טוען נקודות...</StatusMessage>
      ) : points.length === 0 ? (
        !showAddForm && (
          <StatusMessage>
            עדיין לא הוגדרו נקודות ל-switch הזה.
            {isAdmin && ' לחץ על פורט פנוי במפה כדי להוסיף נקודה.'}
          </StatusMessage>
        )
      ) : (
        <div className="table-wrapper">
          {activePortFilter && (
            <div className="port-filter-bar" role="status">
              <span>
                מוצג רק פורט <strong>{activePortFilter}</strong>
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPortFilter(null)}
              >
                הצג הכל ({points.length})
              </button>
            </div>
          )}
          <table className="wall-points-table">
            <thead>
              <tr>
                <th scope="col">פורט ב-switch</th>
                <th scope="col">נקודה בקיר</th>
                <th scope="col">משרד</th>
                <th scope="col">ציוד</th>
                <th scope="col">עובד</th>
                <th scope="col">הערות</th>
                <th scope="col" className="point-actions-column">
                  פעולות
                </th>
              </tr>
            </thead>
            <tbody>
              {visiblePoints.map((point) => {
                const isEditing = editingId === point.id;

                if (isEditing) {
                  return (
                    <tr key={point.id} className="data-row-selected">
                      <td>
                        <PortSelect
                          value={editForm.portNumber}
                          onChange={handleEditChange}
                          portCount={networkSwitch.port_count}
                          usedPorts={usedPorts}
                          currentPointId={point.id}
                          label="פורט ב-switch"
                        />
                      </td>
                      <td>
                        <input
                          className="table-edit-input"
                          name="pointLabel"
                          value={editForm.pointLabel}
                          onChange={handleEditChange}
                          aria-label="נקודה בקיר"
                          required
                        />
                      </td>
                      <td>
                        <input
                          className="table-edit-input"
                          name="office"
                          value={editForm.office}
                          onChange={handleEditChange}
                          aria-label="משרד"
                        />
                      </td>
                      <td>
                        <DeviceSelect
                          value={editForm.deviceKey}
                          onChange={handleEditChange}
                          devices={devices}
                          office={editForm.office}
                          devicePoints={devicePoints}
                          currentPointId={point.id}
                          label="ציוד"
                        />
                      </td>
                      <td>
                        <EmployeeSelect
                          value={editForm.employeeKey}
                          onChange={handleEditChange}
                          employees={employees}
                          office={editForm.office}
                          label="עובד"
                          lockedReason={equipmentLockReason(editForm)}
                        />
                      </td>
                      <td>
                        <input
                          className="table-edit-input"
                          name="notes"
                          value={editForm.notes}
                          onChange={handleEditChange}
                          aria-label="הערות"
                        />
                      </td>
                      <td className="point-actions-column">
                        <div className="table-actions">
                          <button
                            type="button"
                            className="btn btn-confirm"
                            onClick={() => saveEdit(point.id)}
                          >
                            אישור
                          </button>
                          <button type="button" className="btn btn-secondary" onClick={cancelEdit}>
                            ביטול
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={point.id}>
                    <td>
                      <span className="port-badge">{point.port_number}</span>
                    </td>
                    <td title={point.point_label}>{point.point_label}</td>
                    <td>{point.office || '-'}</td>
                    <td title={pointDeviceLabel(point)}>{pointDeviceLabel(point) || '-'}</td>
                    <td title={point.employee_email || ''}>{point.employee_name || '-'}</td>
                    <td title={point.notes || ''}>{point.notes || '-'}</td>
                    <td className="point-actions-column">
                      <div className="table-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-history"
                          onClick={() =>
                            onOpenHistory({
                              title: `היסטוריית נקודה ${point.point_label}`,
                              scope: 'point',
                              params: { wallPointId: point.id },
                            })
                          }
                          aria-label={`היסטוריה של נקודה ${point.point_label}`}
                        >
                          היסטוריה
                        </button>
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              className="btn btn-edit"
                              onClick={() => startEdit(point)}
                            >
                              עריכה
                            </button>
                            <button
                              type="button"
                              className="btn btn-delete"
                              onClick={() => setDeleteCandidate(point)}
                            >
                              מחק
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default WallPointsPanel;
