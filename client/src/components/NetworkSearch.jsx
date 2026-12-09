import { useEffect, useState } from 'react';
import StatusMessage from './StatusMessage';
import { pointDeviceLabel } from '../networkDevices';

const MIN_LENGTH = 2;
const DEBOUNCE_MS = 300;

const errorText = (err) => err.response?.data?.error || err.message;

// Global search over switches and wall points in every building. Picking a result calls
// onSelect({ building, switchId, port }) so the caller can open that switch / port.
function NetworkSearch({ api, onSelect, onUnauthorized }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < MIN_LENGTH) {
      setResults(null);
      setLoading(false);
      setError('');
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .get('/network-search', { params: { q: trimmed } })
        .then((response) => {
          if (cancelled) return;
          setResults(response.data);
          setError('');
        })
        .catch((err) => {
          if (cancelled) return;
          if (err.response?.status === 401) {
            onUnauthorized();
            return;
          }
          setResults(null);
          setError(errorText(err));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, trimmed, onUnauthorized]);

  const total = results ? results.switches.length + results.points.length : 0;

  return (
    <section className="placeholder-section network-search" aria-labelledby="network-search-title">
      <div className="network-search-header">
        <h2 id="network-search-title">חיפוש ברשת</h2>
        <input
          type="search"
          className="search-input network-search-input"
          aria-label="חיפוש ברשת בכל המבנים"
          placeholder="נקודה בקיר, IP, MAC, שם switch, עובד או ציוד"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {trimmed.length > 0 && trimmed.length < MIN_LENGTH && (
        <p className="network-search-hint">יש להקליד לפחות {MIN_LENGTH} תווים</p>
      )}

      {loading ? (
        <StatusMessage>מחפש...</StatusMessage>
      ) : error ? (
        <StatusMessage>שגיאה בחיפוש: {error}</StatusMessage>
      ) : results && total === 0 ? (
        <StatusMessage>לא נמצאו תוצאות עבור "{trimmed}".</StatusMessage>
      ) : results ? (
        <div className="network-search-results" aria-live="polite">
          {results.switches.length > 0 && (
            <div className="network-search-group">
              <h3>Switches ({results.switches.length})</h3>
              <ul>
                {results.switches.map((item) => (
                  <li key={`switch-${item.id}`}>
                    <button
                      type="button"
                      className="network-search-result"
                      onClick={() => onSelect({ building: item.building, switchId: item.id })}
                    >
                      <strong>{item.name}</strong>
                      <span className="network-search-building">מבנה {item.building}</span>
                      <span className="network-search-meta">
                        {[item.manufacturer, item.ip_address, item.mac_address, item.location]
                          .filter(Boolean)
                          .map((text) => (
                            <span key={text} dir="auto">
                              {text}
                            </span>
                          ))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {results.points.length > 0 && (
            <div className="network-search-group">
              <h3>נקודות בקיר ({results.points.length})</h3>
              <ul>
                {results.points.map((point) => (
                  <li key={`point-${point.id}`}>
                    <button
                      type="button"
                      className="network-search-result"
                      onClick={() =>
                        onSelect({
                          building: point.building,
                          switchId: point.switch_id,
                          port: point.port_number,
                        })
                      }
                    >
                      <strong>נקודה {point.point_label}</strong>
                      <span className="network-search-building">מבנה {point.building}</span>
                      <span className="network-search-meta">
                        <span>
                          {point.switch_name} · פורט {point.port_number}
                        </span>
                        {point.office && <span>משרד {point.office}</span>}
                        {point.employee_name && <span>{point.employee_name}</span>}
                        {pointDeviceLabel(point) && <span>{pointDeviceLabel(point)}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {results.truncated && (
            <p className="network-search-hint">מוצגות 25 התוצאות הראשונות בכל קבוצה. כדאי לצמצם את החיפוש.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

export default NetworkSearch;
