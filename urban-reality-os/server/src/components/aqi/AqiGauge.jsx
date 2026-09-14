import { memo } from 'react';
import {
  categoryColorFromAqi,
  categoryNameFromAqi,
  safeAqiNumber,
} from '../../adapters/aqiForecastAdapter';

const MAX_AQI = 500;
const R = 42;
const C = 2 * Math.PI * R;

function formatAqi(value) {
  const n = safeAqiNumber(value);
  return n == null ? '—' : String(Math.round(n));
}

/**
 * Circular AQI gauge — SVG ring mapped to India AQI 0–500.
 */
const AqiGauge = memo(function AqiGauge({ aqi, size = 112, label = 'AQI' }) {
  const n = safeAqiNumber(aqi);
  const color = categoryColorFromAqi(n) || '#64748b';
  const category = categoryNameFromAqi(n) || '—';
  const pct = n == null ? 0 : Math.min(1, Math.max(0, n / MAX_AQI));
  const dash = C * pct;

  return (
    <div className="aqi-gauge" style={{ width: size }}>
      <div className="aqi-gauge__ring" style={{ width: size, height: size }}>
        <svg className="aqi-gauge__svg" viewBox="0 0 100 100" aria-hidden>
          <circle
            cx="50"
            cy="50"
            r={R}
            fill="none"
            stroke="rgba(51,65,85,0.9)"
            strokeWidth="8"
          />
          <circle
            cx="50"
            cy="50"
            r={R}
            fill="none"
            stroke={color}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${C - dash}`}
            style={{ filter: `drop-shadow(0 0 6px ${color}55)` }}
          />
        </svg>
        <div className="aqi-gauge__center">
          <div className="aqi-gauge__value" style={{ color }} data-testid="aqi-current-value">
            {formatAqi(n)}
          </div>
          <div className="aqi-gauge__label">{label}</div>
        </div>
      </div>
      <div className="aqi-gauge__category" style={{ color }} data-testid="aqi-category">
        {category}
      </div>
    </div>
  );
});

export default AqiGauge;
