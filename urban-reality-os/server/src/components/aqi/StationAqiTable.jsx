import { memo, useMemo } from 'react';
import {
  categoryColorFromAqi,
  categoryNameFromAqi,
  safeAqiNumber,
} from '../../adapters/aqiForecastAdapter';

function formatAqi(value) {
  const n = safeAqiNumber(value);
  return n == null ? '—' : String(Math.round(n));
}

function shortCategory(cat) {
  if (!cat) return '—';
  const first = String(cat).split(/\s+/)[0];
  return first || '—';
}

/**
 * Compact station AQI table. Rows from surface hotspots or station list + cache.
 */
const StationAqiTable = memo(function StationAqiTable({
  rows = [],
  selectedId = null,
  onSelect,
  maxRows = 8,
}) {
  const list = useMemo(() => {
    const sorted = [...rows].filter((r) => r?.id);
    sorted.sort((a, b) => {
      const av = safeAqiNumber(a.aqi);
      const bv = safeAqiNumber(b.aqi);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return bv - av;
    });
    return sorted.slice(0, maxRows);
  }, [rows, maxRows]);

  if (!list.length) {
    return (
      <div style={{ fontSize: 10, color: '#64748b', marginTop: 6 }}>
        Waiting for station data…
      </div>
    );
  }

  return (
    <div className="aqi-station-table-wrap aqi-scroll">
      <table className="aqi-station-table">
        <thead>
          <tr>
            <th>Station</th>
            <th style={{ textAlign: 'right' }}>AQI</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {list.map((row) => {
            const color = categoryColorFromAqi(row.aqi) || '#64748b';
            const cat = row.category || categoryNameFromAqi(row.aqi);
            const active = selectedId && String(selectedId) === String(row.id);
            return (
              <tr
                key={row.id}
                className={`aqi-station-table__row${active ? ' is-active' : ''}`}
                onClick={() => onSelect?.(row.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect?.(row.id);
                  }
                }}
                tabIndex={0}
                role="button"
                aria-pressed={active}
              >
                <td className="aqi-station-table__name">{row.name || row.id}</td>
                <td className="aqi-station-table__aqi" style={{ color }}>
                  {formatAqi(row.aqi)}
                </td>
                <td>
                  <span className="aqi-station-table__status">
                    <span className="aqi-station-table__dot" style={{ background: color }} />
                    {shortCategory(cat)}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
});

export default StationAqiTable;
