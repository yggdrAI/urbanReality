import useMapStore from '../store/useMapStore';
import { BASE_YEAR, MAX_YEAR } from '../constants/mapConstants';
import { simulationEngine } from '../engines/SimulationEngine';
import { useEffect, useMemo, useState } from 'react';
import mapEngine from '../engines/MapEngine';

const pct = (val, min, max) =>
  `${Math.round(((val - min) / (max - min)) * 100)}%`;

const YEAR_TICKS = [BASE_YEAR, 2030, 2035, MAX_YEAR];
const SKY_TICKS = ['00:00', '06:00', '12:00', '18:00', '24:00'];
const AQI_HORIZON_TICKS = [
  { id: 'current', label: 'NOW' },
  { id: 3, label: '+3h' },
  { id: 6, label: '+6h' },
  { id: 12, label: '+12h' },
  { id: 24, label: '+24h' },
  { id: 48, label: '+48h' },
  { id: 72, label: '+72h' },
];

const THUMB_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600&family=DM+Mono:wght@400;500&display=swap');
  .ts-thumb { -webkit-appearance: none; appearance: none; }
  .ts-thumb::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 12px; height: 12px;
    border-radius: 50%;
    cursor: pointer;
    transition: transform 0.15s;
  }
  .ts-thumb::-webkit-slider-thumb:hover { transform: scale(1.35); }
  .ts-thumb::-moz-range-thumb {
    width: 12px; height: 12px;
    border-radius: 50%; border: none; cursor: pointer;
  }
  .ts-blue::-webkit-slider-thumb  { background: #60a5fa; box-shadow: 0 0 0 3px rgba(96,165,250,0.2); }
  .ts-blue::-moz-range-thumb      { background: #60a5fa; }
  .ts-indigo::-webkit-slider-thumb { background: #a5b4fc; box-shadow: 0 0 0 3px rgba(165,180,252,0.2); }
  .ts-indigo::-moz-range-thumb     { background: #a5b4fc; }
  .ts-amber::-webkit-slider-thumb { background: #fbbf24; box-shadow: 0 0 0 3px rgba(251,191,36,0.25); }
  .ts-amber::-moz-range-thumb     { background: #fbbf24; }
`;

const sliderBase = {
  WebkitAppearance: 'none', appearance: 'none',
  width: '100%', height: '2px',
  borderRadius: '999px', border: 'none',
  outline: 'none', cursor: 'pointer', display: 'block',
};

export default function TimeSlider({forceSky=false}) {
  const year = useMapStore((s) => s.year);
  const setYear = useMapStore((s) => s.setYear);
  const macroData = useMapStore((s) => s.macroData);
  const aqiMode = useMapStore((s) => s.aqiMode);
  const mapHorizon = useMapStore((s) => s.aqiMapHorizon) || 'current';
  const setMapHorizon = useMapStore((s) => s.setAqiMapHorizon);
  const timelineSummary = useMapStore((s) => s.aqiTimelineSummary);
  const [skyTime, setSkyTime] = useState(12);

  useEffect(() => {
    if (aqiMode) return;
    simulationEngine.setYear(year, {
      population: macroData?.population?.value,
      populationGrowthRate: 0.019,
      infrastructureCapacity: 1.0,
      environmentIndex: 0.55,
      baseRisk: 0.28,
    });
  }, [year, macroData, aqiMode]);

  useEffect(() => { mapEngine.setTime(skyTime); }, [skyTime]);

  const skyLabel = `${Math.floor(skyTime)}:${String(Math.floor((skyTime % 1) * 60)).padStart(2, '0')}`;

  const horizonIndex = useMemo(() => {
    const idx = AQI_HORIZON_TICKS.findIndex((t) => String(t.id) === String(mapHorizon));
    return idx >= 0 ? idx : 0;
  }, [mapHorizon]);

  const horizonAvg = timelineSummary?.byHorizon?.[String(mapHorizon)];

  const monoVal = {
    fontFamily: "'DM Mono', monospace",
    fontSize: '18px',
    fontWeight: 600,
    color: '#f8fafc',
    letterSpacing: '-0.01em',
    lineHeight: 1,
  };

  const sectionLabel = {
    fontFamily: "'DM Sans', sans-serif",
    fontSize: '11px',
    fontWeight: 600,
    letterSpacing: '0.12em',
    textTransform: 'uppercase',
    color: '#94a3b8',
  };

  if (aqiMode && !forceSky) {
    return (
      <>
        <style>{THUMB_CSS}</style>
        <div className="aqi-timeline-dock aqi-glass">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
            <div style={sectionLabel}>AQI Forecast Horizon</div>
            <div style={monoVal}>
              {AQI_HORIZON_TICKS[horizonIndex]?.label || 'NOW'}
              {horizonAvg != null ? (
                <span style={{ fontSize: 12, color: '#94a3b8', marginLeft: 8, fontWeight: 500 }}>
                  NCR ~{Math.round(horizonAvg)}
                </span>
              ) : null}
            </div>
          </div>
          <input
            aria-label="AQI forecast horizon" className="ts-thumb ts-amber"
            type="range"
            min={0}
            max={AQI_HORIZON_TICKS.length - 1}
            step={1}
            value={horizonIndex}
            onChange={(e) => {
              const tick = AQI_HORIZON_TICKS[Number(e.target.value)];
              if (tick) setMapHorizon(tick.id);
            }}
            style={{
              ...sliderBase,
              background: `linear-gradient(90deg, #fbbf24 ${pct(horizonIndex, 0, AQI_HORIZON_TICKS.length - 1)}, rgba(148,163,184,0.25) 0)`,
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
            {AQI_HORIZON_TICKS.map((t) => (
              <button
                key={String(t.id)}
                type="button"
                onClick={() => setMapHorizon(t.id)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: String(mapHorizon) === String(t.id) ? '#fbbf24' : '#64748b',
                  fontSize: 10,
                  fontWeight: 700,
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
          {timelineSummary?.peak ? (
            <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 8 }}>
              City peak forecast {Math.round(timelineSummary.peak.aqi)} at +{timelineSummary.peak.horizon}h
            </div>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <div className="ur-skypanel">
      <div className="ur-hero__label"><span>Projection year</span><span className="ur-pill">Illustrative</span></div>
      <div className="ur-hero" style={{ margin: '2px 0 6px' }}><strong style={{ fontSize: 34 }}>{year}</strong></div>
      <input
        type="range" className="ur-range" aria-label="Simulation year"
        min={BASE_YEAR} max={MAX_YEAR} step="1" value={year}
        onChange={(e) => setYear(Number(e.target.value))}
        style={{ '--filled': pct(year, BASE_YEAR, MAX_YEAR) }}
      />
      <div className="ur-ticks">{YEAR_TICKS.map((t) => <span key={t} data-on={t === year || undefined}>{t}</span>)}</div>

      <div className="ur-hero__label" style={{ marginTop: 18 }}><span>Sky lighting</span><span style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--ur-text)' }}>{skyLabel}</span></div>
      <input
        type="range" className="ur-range" aria-label="Sky lighting hour"
        min="0" max="24" step="0.5" value={skyTime}
        onChange={(e) => setSkyTime(Number(e.target.value))}
        style={{ '--filled': pct(skyTime, 0, 24) }}
      />
      <div className="ur-ticks">{SKY_TICKS.map((t) => <span key={t}>{t}</span>)}</div>
      <small className="ur-note" style={{ marginTop: 12 }}>The projection year drives illustrative growth scenarios; sky lighting only changes the map's rendering.</small>
    </div>
  );
}
