import { useCallback, useEffect, useState } from 'react';
import GlobalFeedback from './GlobalFeedback';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import PageHeader from './PageHeader';
import PendingLinksSection from './PendingLinksSection';
import StatusMessage from './StatusMessage';

const issueLabels = {
  equipment_scrapped: 'ציוד גרוט',
  equipment_moved: 'ציוד הועבר',
  accessory_moved: 'ציוד נלווה הועבר',
  employee_missing: 'עובד לא במשרד',
};

const percent = (ratio) => `${Math.round(ratio * 100)}%`;

// Port usage bar. Near-full usage is marked with text + icon, not color alone.
function UsageMeter({ used, total, usage, nearFullRatio }) {
  const nearFull = total > 0 && usage >= nearFullRatio;
  return (
    <div className={`usage-meter ${nearFull ? 'usage-meter-near-full' : ''}`}>
      <div className="usage-meter-track" aria-hidden="true">
        <div className="usage-meter-fill" style={{ width: `${Math.min(usage, 1) * 100}%` }} />
      </div>
      <span className="usage-meter-text">
        {used} / {total} ({percent(usage)})
        {nearFull && <span className="usage-meter-flag"> ⚠ כמעט מלא</span>}
      </span>
    </div>
  );
}

function StatTile({ label, value, detail, tone }) {
  return (
    <div className={`stat-tile ${tone ? `stat-tile-${tone}` : ''}`}>
      <span className="stat-tile-label">{label}</span>
      <strong className="stat-tile-value">{value}</strong>
      {detail && <span className="stat-tile-detail">{detail}</span>}
    </div>
  );
}

// onOpen({ building, switchId?, port? }) opens the building page at that switch / port.
function NetworkDashboardPage({
  notification,
  onCloseNotification,
  deleteCandidateId,
  onCancelDelete,
  onConfirmDelete,
  onBack,
  onLogout,
  api,
  onOpen,
  isAdmin = false,
  onNotify,
}) {
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const response = await api.get('/network-dashboard');
      setDashboard(response.data);
    } catch (err) {
      if (err.response?.status === 401) {
        onLogout();
        return;
      }
      setError(err.response?.data?.error || err.message);
    } finally {
      setLoading(false);
    }
  }, [api, onLogout]);

  useEffect(() => {
    load();
  }, [load]);

  const totals = dashboard?.totals;

  return (
    <div className="app-container">
      <GlobalFeedback notification={notification} onClose={onCloseNotification} />
      <DeleteConfirmDialog
        open={Boolean(deleteCandidateId)}
        onCancel={onCancelDelete}
        onConfirm={onConfirmDelete}
      />
      <PageHeader
        title="דשבורד רשת"
        subtitle="תפוסת פורטים, ציוד שממתין לנקודה ונקודות שדורשות טיפול"
        onBack={onBack}
        onLogout={onLogout}
      />

      {loading && !dashboard ? (
        <StatusMessage>טוען נתוני רשת...</StatusMessage>
      ) : error ? (
        <section className="placeholder-section">
          <StatusMessage>שגיאה בטעינת הדשבורד: {error}</StatusMessage>
          <button type="button" className="btn btn-secondary" onClick={load}>
            נסה שוב
          </button>
        </section>
      ) : dashboard && totals.switchCount === 0 ? (
        <section className="placeholder-section">
          <StatusMessage>עדיין לא הוגדרו switches באף מבנה.</StatusMessage>
        </section>
      ) : dashboard ? (
        <>
          <section className="stat-tiles" aria-label="סיכום רשת">
            <StatTile
              label="פורטים בשימוש"
              value={percent(totals.usage)}
              detail={`${totals.usedPorts} מתוך ${totals.portCount} · ${totals.switchCount} switches`}
            />
            <StatTile
              label="נקודות מקושרות לציוד"
              value={totals.linkedPoints}
              detail={`מתוך ${totals.usedPorts} נקודות`}
            />
            <StatTile
              label="נקודות בלי ציוד ובלי עובד"
              value={totals.unassignedPoints}
              detail="כדאי להשלים קישור"
            />
            <StatTile
              label="Switches כמעט מלאים"
              value={totals.nearFullSwitches}
              detail={`תפוסה של ${percent(dashboard.nearFullRatio)} ומעלה`}
              tone={totals.nearFullSwitches > 0 ? 'warning' : undefined}
            />
            <StatTile
              label="נקודות לבדיקה"
              value={totals.issueCount}
              detail={totals.issueCount > 0 ? 'פירוט בהמשך' : 'הכול תקין'}
              tone={totals.issueCount > 0 ? 'serious' : 'good'}
            />
          </section>

          <PendingLinksSection
            api={api}
            isAdmin={isAdmin}
            onOpen={onOpen}
            onLinked={load}
            onNotify={onNotify}
            onLogout={onLogout}
          />

          <section className="table-section" aria-labelledby="dashboard-buildings-title">
            <div className="table-header">
              <h2 id="dashboard-buildings-title">תפוסה לפי מבנה</h2>
              <button type="button" className="btn btn-secondary" onClick={load} disabled={loading}>
                {loading ? 'מרענן...' : 'רענון'}
              </button>
            </div>
            <div className="table-wrapper">
              <table className="dashboard-table">
                <thead>
                  <tr>
                    <th scope="col">מבנה</th>
                    <th scope="col">Switches</th>
                    <th scope="col" className="dashboard-usage-column">פורטים בשימוש</th>
                    <th scope="col">מקושרות לציוד</th>
                    <th scope="col">לבדיקה</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.buildings.map((building) => (
                    <tr key={building.building}>
                      <td>
                        <button
                          type="button"
                          className="dashboard-link"
                          onClick={() => onOpen({ building: building.building })}
                        >
                          {building.building}
                        </button>
                      </td>
                      <td>{building.switchCount}</td>
                      <td className="dashboard-usage-column">
                        <UsageMeter
                          used={building.usedPorts}
                          total={building.portCount}
                          usage={building.usage}
                          nearFullRatio={dashboard.nearFullRatio}
                        />
                      </td>
                      <td>{building.linkedPoints}</td>
                      <td>{building.issueCount || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="dashboard-columns">
            <section className="table-section" aria-labelledby="dashboard-full-title">
              <h2 id="dashboard-full-title">Switches כמעט מלאים</h2>
              {dashboard.nearFullSwitches.length === 0 ? (
                <StatusMessage>
                  אין switches בתפוסה של {percent(dashboard.nearFullRatio)} ומעלה.
                </StatusMessage>
              ) : (
                <ul className="dashboard-list">
                  {dashboard.nearFullSwitches.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="network-search-result"
                        onClick={() => onOpen({ building: item.building, switchId: item.id })}
                      >
                        <strong>{item.name}</strong>
                        <span className="network-search-building">מבנה {item.building}</span>
                        <UsageMeter
                          used={item.usedPorts}
                          total={item.portCount}
                          usage={item.usage}
                          nearFullRatio={dashboard.nearFullRatio}
                        />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="table-section" aria-labelledby="dashboard-issues-title">
              <h2 id="dashboard-issues-title">נקודות לבדיקה ({dashboard.issues.length})</h2>
              {dashboard.issues.length === 0 ? (
                <StatusMessage>כל הקישורים של הנקודות תואמים לרישום הציוד.</StatusMessage>
              ) : (
                <ul className="dashboard-list">
                  {dashboard.issues.map((issue) => (
                    <li key={issue.pointId}>
                      <button
                        type="button"
                        className="network-search-result"
                        onClick={() =>
                          onOpen({
                            building: issue.building,
                            switchId: issue.switchId,
                            port: issue.port,
                          })
                        }
                      >
                        <span className="history-action dashboard-issue-badge">
                          {issueLabels[issue.kind] || issue.kind}
                        </span>
                        <strong>נקודה {issue.pointLabel}</strong>
                        <span className="network-search-building">מבנה {issue.building}</span>
                        <span className="network-search-meta">
                          <span>
                            {issue.switchName} · פורט {issue.port}
                          </span>
                          <span>{issue.message}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}

export default NetworkDashboardPage;
