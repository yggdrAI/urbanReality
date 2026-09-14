import { memo, useMemo } from 'react';
import { safeAqiNumber } from '../../adapters/aqiForecastAdapter';

/** Soft scale ceilings for bar fill (µg/m³) — display only, not health thresholds. */
const SCALES = {
  pm25: 250,
  pm10: 400,
  no2: 200,
  o3: 200,
};

const LABELS = {
  pm25: 'PM2.5',
  pm10: 'PM10',
  no2: 'NO₂',
  o3: 'O₃',
};

const COLORS = ['#38bdf8', '#818cf8', '#f59e0b', '#34d399'];

function formatVal(value, digits = 1) {
  const n = safeAqiNumber(value);
  if (n == null) return '—';
  return `${n.toFixed(digits)} µg/m³`;
}

/**
 * Horizontal pollutant bars — raw µg/m³ labels, no fabricated WHO %.
 */
const PollutantBars = memo(function PollutantBars({ pollutants = {} }) {
  const rows = useMemo(
    () =>
      ['pm25', 'pm10', 'no2', 'o3'].map((key, i) => {
        const n = safeAqiNumber(pollutants[key]);
        const max = SCALES[key];
        const pct = n == null ? 0 : Math.min(100, Math.max(2, (n / max) * 100));
        return {
          key,
          label: LABELS[key],
          value: formatVal(n),
          pct,
          color: COLORS[i],
        };
      }),
    [pollutants],
  );

  return (
    <div className="aqi-pollutant-bars" aria-label="Pollutant concentrations">
      {rows.map((row) => (
        <div key={row.key} className="aqi-pollutant-bars__row">
          <span className="aqi-pollutant-bars__name">{row.label}</span>
          <div className="aqi-pollutant-bars__track">
            <div
              className="aqi-pollutant-bars__fill"
              style={{ width: `${row.pct}%`, background: row.color }}
            />
          </div>
          <span className="aqi-pollutant-bars__val">{row.value}</span>
        </div>
      ))}
    </div>
  );
});

export default PollutantBars;
