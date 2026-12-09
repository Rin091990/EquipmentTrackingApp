import { useCallback, useEffect, useRef, useState } from 'react';
import StatusMessage from './StatusMessage';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import WallPointsPanel from './WallPointsPanel';
import NetworkHistoryDialog from './NetworkHistoryDialog';

const emptySwitchForm = {
  manufacturer: '',
  name: '',
  macAddress: '',
  ipAddress: '',
  poePorts: '',
  portCount: '24',
  location: '',
};

const POE_OPTIONS = ['12', '24', '48'];

const toSwitchForm = (item) => ({
  manufacturer: item.manufacturer || '',
  name: item.name || '',
  macAddress: item.mac_address || '',
  ipAddress: item.ip_address || '',
  poePorts: item.poe_ports ? String(item.poe_ports) : '',
  portCount: String(item.port_count),
  location: item.location || '',
});

const safeFileName = (text) => String(text).replace(/[\\/:*?"<>|]/g, '-');

// Error responses to a blob request arrive as a Blob; read the JSON message out of it.
const blobErrorText = async (err) => {
  const data = err.response?.data;
  if (data instanceof Blob) {
    try {
      return JSON.parse(await data.text()).error || err.message;
    } catch (parseError) {
      return err.message;
    }
  }
  return errorText(err);
};

const sortByName = (rows) => [...rows].sort((a, b) => a.name.localeCompare(b.name, 'he'));

const errorText = (err) => err.response?.data?.error || err.message;

function SwitchSection({
  api,
  building,
  isAdmin,
  onNotify,
  onUnauthorized,
  employees,
  devices,
  focus,
  onFocusHandled,
}) {
  const [switches, setSwitches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [switchForm, setSwitchForm] = useState(emptySwitchForm);
  const [showForm, setShowForm] = useState(false);
  const [editingSwitchId, setEditingSwitchId] = useState(null);
  const [openSwitchId, setOpenSwitchId] = useState(null);
  const [deleteCandidate, setDeleteCandidate] = useState(null);
  const [historyRequest, setHistoryRequest] = useState(null);
  // Building whose switch list is currently loaded (null while loading).
  const [loadedBuilding, setLoadedBuilding] = useState(null);
  const [focusPort, setFocusPort] = useState(null);
  const scrollToPanelRef = useRef(false);
  const closeHistory = useCallback(() => setHistoryRequest(null), []);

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
      setLoadedBuilding(null);
      const response = await api.get('/switches', { params: { building } });
      setSwitches(response.data);
      setLoadedBuilding(building);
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

  // A search result asked for a switch (and maybe a port): open it once the list is loaded.
  useEffect(() => {
    if (!focus || focus.building !== building || loadedBuilding !== building) return;

    onFocusHandled();
    if (!switches.some((item) => item.id === focus.switchId)) {
      onNotify('ה-switch לא נמצא, ייתכן שנמחק', 'error');
      return;
    }
    setFocusPort(focus.port ?? null);
    setOpenSwitchId(focus.switchId);
    scrollToPanelRef.current = true;
  }, [focus, building, loadedBuilding, switches, onFocusHandled, onNotify]);

  // Runs after the panel for the focused switch has rendered.
  useEffect(() => {
    if (!scrollToPanelRef.current || !openSwitchId) return;
    scrollToPanelRef.current = false;
    document
      .getElementById('wall-points-panel')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [openSwitchId]);

  const toggleSwitch = (switchId) => {
    setFocusPort(null);
    setOpenSwitchId((current) => (current === switchId ? null : switchId));
  };

  const handleFormChange = (e) => {
    const { name, value } = e.target;
    setSwitchForm((current) => ({ ...current, [name]: value }));
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingSwitchId(null);
    setSwitchForm(emptySwitchForm);
  };

  const openCreateForm = () => {
    setEditingSwitchId(null);
    setSwitchForm(emptySwitchForm);
    setShowForm(true);
  };

  const startEditSwitch = (item) => {
    setEditingSwitchId(item.id);
    setSwitchForm(toSwitchForm(item));
    setShowForm(true);
    requestAnimationFrame(() => document.getElementById('switch-manufacturer')?.focus());
  };

  const handleSubmitSwitch = async (e) => {
    e.preventDefault();

    try {
      if (editingSwitchId) {
        const response = await api.put(`/switches/${editingSwitchId}`, switchForm);
        setSwitches((current) =>
          sortByName(
            current.map((item) => (item.id === editingSwitchId ? response.data.row : item))
          )
        );
        onNotify('ה-switch עודכן בהצלחה!', 'success');
      } else {
        const response = await api.post('/switches', { ...switchForm, building });
        setSwitches((current) => sortByName([...current, response.data.row]));
        setOpenSwitchId(response.data.row.id);
        onNotify('ה-switch נשמר בהצלחה!', 'success');
      }
      closeForm();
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
      if (editingSwitchId === target.id) closeForm();
      onNotify('ה-switch נמחק', 'success');
    } catch (err) {
      handleRequestError(err, 'שגיאה במחיקה');
    }
  };

  const exportNetwork = useCallback(
    async ({ switchId, name }) => {
      try {
        const response = await api.get('/network-export', {
          params: { building, switchId },
          responseType: 'blob',
        });
        const date = new Date().toISOString().split('T')[0];
        const url = window.URL.createObjectURL(response.data);
        const link = document.createElement('a');
        link.href = url;
        link.download = safeFileName(`network-${name}-${date}.xlsx`);
        link.click();
        window.URL.revokeObjectURL(url);
      } catch (err) {
        if (err.response?.status === 401) {
          onUnauthorized();
          return;
        }
        onNotify(`שגיאה בייצוא: ${await blobErrorText(err)}`, 'error');
      }
    },
    [api, building, onNotify, onUnauthorized]
  );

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
      <NetworkHistoryDialog
        api={api}
        request={historyRequest}
        onClose={closeHistory}
        onRequestError={handleRequestError}
      />

      <div className="table-header">
        <h2 id="switch-section-title">
          Switches במבנה {building} ({switches.length})
        </h2>
        <div className="switch-header-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => exportNetwork({ name: building })}
            disabled={switches.length === 0}
            title={switches.length === 0 ? 'אין switches לייצוא' : 'כל ה-switches במבנה'}
          >
            ייצוא ל-Excel
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() =>
              setHistoryRequest({
                title: `היסטוריית רשת · מבנה ${building}`,
                scope: 'building',
                params: { building },
              })
            }
          >
            היסטוריה
          </button>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-bulk-action"
              onClick={showForm ? closeForm : openCreateForm}
              aria-expanded={showForm}
            >
              {showForm ? 'ביטול' : '+ הוסף switch'}
            </button>
          )}
        </div>
      </div>

      {isAdmin && showForm && editingSwitchId && (
        <p className="switch-form-title">
          עריכת switch: <strong>{switches.find((item) => item.id === editingSwitchId)?.name}</strong>
        </p>
      )}

      {isAdmin && showForm && (
        <form
          className="switch-form"
          onSubmit={handleSubmitSwitch}
          aria-label={editingSwitchId ? 'עריכת switch' : 'הוספת switch'}
        >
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
          <div className="form-group">
            <label htmlFor="switch-location">מיקום:</label>
            <input
              id="switch-location"
              name="location"
              type="text"
              placeholder="למשל ארון תקשורת קומה 2"
              value={switchForm.location}
              onChange={handleFormChange}
            />
          </div>
          <button type="submit" className="btn btn-primary switch-form-submit">
            {editingSwitchId ? 'שמור שינויים' : 'שמור switch'}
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
                  <tr
                    key={item.id}
                    className={isOpen || item.id === editingSwitchId ? 'data-row-selected' : undefined}
                  >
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
                          onClick={() => toggleSwitch(item.id)}
                          aria-expanded={isOpen}
                          aria-controls="wall-points-panel"
                        >
                          {isOpen ? 'סגור' : 'פריטים'}
                        </button>
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              className="btn btn-edit switch-row-button"
                              onClick={() => startEditSwitch(item)}
                              aria-label={`ערוך את ${item.name}`}
                            >
                              עריכה
                            </button>
                            <button
                              type="button"
                              className="btn btn-delete switch-row-button"
                              onClick={() => setDeleteCandidate(item)}
                              aria-label={`מחק את ${item.name}`}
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
          devices={devices}
          onOpenHistory={setHistoryRequest}
          onExport={exportNetwork}
          initialPortFilter={focusPort}
        />
      )}
    </section>
  );
}

export default SwitchSection;
