import { useCallback, useEffect, useState } from 'react';
import StatusMessage from './StatusMessage';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import WallPointsPanel from './WallPointsPanel';

const emptySwitchForm = {
  manufacturer: '',
  name: '',
  macAddress: '',
  ipAddress: '',
  poePorts: '',
  portCount: '24',
};

const POE_OPTIONS = ['12', '24', '48'];

const errorText = (err) => err.response?.data?.error || err.message;

function SwitchSection({ api, building, isAdmin, onNotify, onUnauthorized, employees }) {
  const [switches, setSwitches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [switchForm, setSwitchForm] = useState(emptySwitchForm);
  const [showForm, setShowForm] = useState(false);
  const [openSwitchId, setOpenSwitchId] = useState(null);
  const [deleteCandidate, setDeleteCandidate] = useState(null);

  const handleRequestError = useCallback(
    (err, prefix) => {
      if (err.response?.status === 401) {
        onUnauthorized();
        return;
      }
      onNotify(`${prefix}: ${errorText(err)}`, 'error');
    },
    [onNotify, onUnauthorized]
  );

  const fetchSwitches = useCallback(async () => {
    if (!building) return;

    try {
      setLoading(true);
      const response = await api.get('/switches', { params: { building } });
      setSwitches(response.data);
    } catch (err) {
      handleRequestError(err, 'שגיאה בטעינת switches');
    } finally {
      setLoading(false);
    }
  }, [api, building, handleRequestError]);

  useEffect(() => {
    setOpenSwitchId(null);
    fetchSwitches();
  }, [fetchSwitches]);

  const handleFormChange = (e) => {
    const { name, value } = e.target;
    setSwitchForm((current) => ({ ...current, [name]: value }));
  };

  const handleCreateSwitch = async (e) => {
    e.preventDefault();

    try {
      const response = await api.post('/switches', { ...switchForm, building });
      setSwitches((current) =>
        [...current, response.data.row].sort((a, b) => a.name.localeCompare(b.name, 'he'))
      );
      setSwitchForm(emptySwitchForm);
      setShowForm(false);
      setOpenSwitchId(response.data.row.id);
      onNotify('ה-switch נשמר בהצלחה!', 'success');
    } catch (err) {
      handleRequestError(err, 'שגיאה');
    }
  };

  const confirmDeleteSwitch = async () => {
    const target = deleteCandidate;
    setDeleteCandidate(null);

    try {
      await api.delete(`/switches/${target.id}`);
      setSwitches((current) => current.filter((item) => item.id !== target.id));
      setOpenSwitchId((current) => (current === target.id ? null : current));
      onNotify('ה-switch נמחק', 'success');
    } catch (err) {
      handleRequestError(err, 'שגיאה במחיקה');
    }
  };

  const handlePointCountChange = useCallback((switchId, pointCount) => {
    setSwitches((current) =>
      current.map((item) => (item.id === switchId ? { ...item, point_count: pointCount } : item))
    );
  }, []);

  const openSwitch = switches.find((item) => item.id === openSwitchId) || null;

  return (
    <section className="table-section switch-section" aria-labelledby="switch-section-title">
      <DeleteConfirmDialog
        open={Boolean(deleteCandidate)}
        title="מחיקת switch"
        description={`למחוק את ${deleteCandidate?.name || 'ה-switch'} וכל הנקודות שמשויכות אליו?`}
        onCancel={() => setDeleteCandidate(null)}
        onConfirm={confirmDeleteSwitch}
      />

      <div className="table-header">
        <h2 id="switch-section-title">
          Switches במבנה {building} ({switches.length})
        </h2>
        {isAdmin && (
          <button
            type="button"
            className="btn btn-bulk-action"
            onClick={() => setShowForm((current) => !current)}
            aria-expanded={showForm}
          >
            {showForm ? 'ביטול' : '+ הוסף switch'}
          </button>
        )}
      </div>

      {isAdmin && showForm && (
        <form className="switch-form" onSubmit={handleCreateSwitch}>
          <div className="form-group">
            <label htmlFor="switch-manufacturer">חברה:</label>
            <input
              id="switch-manufacturer"
              name="manufacturer"
              type="text"
              placeholder="למשל Cisco"
              value={switchForm.manufacturer}
              onChange={handleFormChange}
              required
            />
          </div>
          <div className="form-group">
            <label htmlFor="switch-name">שם Switch:</label>
            <input
              id="switch-name"
              name="name"
              type="text"
              placeholder="למשל SW-1"
              value={switchForm.name}
              onChange={handleFormChange}
              required
            />
          </div>
          <div className="form-group">
            <label htmlFor="switch-mac">כתובת MAC:</label>
            <input
              id="switch-mac"
              name="macAddress"
              type="text"
              dir="ltr"
              placeholder="AA:BB:CC:DD:EE:FF"
              pattern="^\s*([0-9A-Fa-f]{2}[:\-]?){5}[0-9A-Fa-f]{2}\s*$|^\s*[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}\s*$"
              title="לדוגמה AA:BB:CC:DD:EE:FF"
              value={switchForm.macAddress}
              onChange={handleFormChange}
            />
          </div>
          <div className="form-group">
            <label htmlFor="switch-ip">כתובת IP:</label>
            <input
              id="switch-ip"
              name="ipAddress"
              type="text"
              dir="ltr"
              placeholder="10.0.0.1"
              value={switchForm.ipAddress}
              onChange={handleFormChange}
            />
          </div>
          <div className="form-group">
            <label htmlFor="switch-poe">POE:</label>
            <select
              id="switch-poe"
              name="poePorts"
              value={switchForm.poePorts}
              onChange={handleFormChange}
            >
              <option value="">ללא POE</option>
              {POE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label htmlFor="switch-ports">מספר פורטים:</label>
            <input
              id="switch-ports"
              name="portCount"
              type="number"
              min="1"
              max="96"
              value={switchForm.portCount}
              onChange={handleFormChange}
              required
            />
          </div>
          <button type="submit" className="btn btn-primary switch-form-submit">
            שמור switch
          </button>
        </form>
      )}

      {loading ? (
        <StatusMessage>טוען switches...</StatusMessage>
      ) : switches.length === 0 ? (
        <StatusMessage>אין switches במבנה הזה.</StatusMessage>
      ) : (
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th scope="col">חברה</th>
                <th scope="col">שם Switch</th>
                <th scope="col">כתובת MAC</th>
                <th scope="col">כתובת IP</th>
                <th scope="col">POE</th>
                <th scope="col">פורטים בשימוש</th>
                <th scope="col" className="switch-actions-column">
                  פריטים
                </th>
              </tr>
            </thead>
            <tbody>
              {switches.map((item) => {
                const isOpen = item.id === openSwitchId;

                return (
                  <tr key={item.id} className={isOpen ? 'data-row-selected' : undefined}>
                    <td title={item.manufacturer || ''}>{item.manufacturer || '-'}</td>
                    <td title={item.name}>{item.name}</td>
                    <td dir="ltr" className="switch-ip-cell" title={item.mac_address || ''}>
                      {item.mac_address || '-'}
                    </td>
                    <td dir="ltr" className="switch-ip-cell">
                      {item.ip_address || '-'}
                    </td>
                    <td>{item.poe_ports || '-'}</td>
                    <td>
                      <span className="port-usage">
                        {item.point_count} / {item.port_count}
                      </span>
                    </td>
                    <td className="switch-actions-column">
                      <div className="switch-row-actions">
                        <button
                          type="button"
                          className="details-row-button"
                          onClick={() => setOpenSwitchId(isOpen ? null : item.id)}
                          aria-expanded={isOpen}
                          aria-controls="wall-points-panel"
                        >
                          {isOpen ? 'סגור' : 'פריטים'}
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn btn-delete switch-delete-button"
                            onClick={() => setDeleteCandidate(item)}
                            aria-label={`מחק את ${item.name}`}
                          >
                            מחק
                          </button>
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

      {openSwitch && (
        <WallPointsPanel
          key={openSwitch.id}
          api={api}
          networkSwitch={openSwitch}
          isAdmin={isAdmin}
          onClose={() => setOpenSwitchId(null)}
          onRequestError={handleRequestError}
          onNotify={onNotify}
          onPointCountChange={handlePointCountChange}
          employees={employees}
        />
      )}
    </section>
  );
}

export default SwitchSection;
