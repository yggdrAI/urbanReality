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

export default function TimeSlider() {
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

  if (aqiMode) {
    return (
      <>
        <style>{THUMB_CSS}</style>
        <div
          style={{
            position: 'fixed',
            left: '50%',
            bottom: 22,
            transform: 'translateX(-50%)',
            zIndex: 26,
            width: 'min(520px, calc(100vw - 48px))',
            padding: '12px 16px 14px',
            borderRadius: 14,
            background: 'rgba(8,15,32,0.92)',
            border: '1px solid rgba(148,163,184,0.28)',
            boxShadow: '0 12px 28px rgba(0,0,0,0.35)',
            pointerEvents: 'auto',
          }}
        >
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
            className="ts-thumb ts-amber"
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
    <>
      <style>{THUMB_CSS}</style>
      <div style={{
        background: 'rgba(6, 12, 28, 0.62)',
        border: '1px solid rgba(96, 165, 250, 0.12)',
        borderRadius: '14px',
        overflow: 'hidden',
        width: '100%', minWidth: '300px', maxWidth: '360px',
        backdropFilter: 'blur(28px)',
        WebkitBackdropFilter: 'blur(28px)',
        boxSizing: 'border-box',
      }}>

        <div style={{
          background: 'rgba(37, 99, 235, 0.1)',
          borderBottom: '1px solid rgba(96, 165, 250, 0.08)',
          padding: '6px 10px',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
        }}>
          <div style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#60a5fa', opacity: 0.9 }} />
          <span style={{ fontFamily: "'DM Sans', sans-serif", fontSize: '10px', fontWeight: 600, letterSpacing: '0.14em', textTransform: 'uppercase', color: '#93c5fd' }}>
            Timeline
          </span>
        </div>

        <div style={{ padding: '8px 10px' }}>
          <div style={{ marginBottom: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '7px' }}>
              <span style={sectionLabel}>Simulation Year</span>
              <span style={monoVal}>{year}</span>
            </div>
            <input
              type="range"
              className="ts-thumb ts-blue"
              min={BASE_YEAR} max={MAX_YEAR} step="1" value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              style={{
                ...sliderBase,
                background: `linear-gradient(to right, #60a5fa ${pct(year, BASE_YEAR, MAX_YEAR)}, rgba(255,255,255,0.07) ${pct(year, BASE_YEAR, MAX_YEAR)})`,
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '5px' }}>
              {YEAR_TICKS.map((t) => (
                <span key={t} style={{
                  fontFamily: "'DM Mono', monospace",
                  fontSize: '10px',
                  color: t === year ? '#93c5fd' : '#475569',
                  fontWeight: t === year ? 600 : 400,
                  transition: 'color 0.2s',
                }}>{t}</span>
              ))}
            </div>
          </div>

          <div style={{ height: '1px', background: 'rgba(255,255,255,0.05)', margin: '0 0 10px' }} />

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '7px' }}>
              <span style={sectionLabel}>Sky Time</span>
              <span style={{ ...monoVal, color: '#c7d2fe' }}>{skyLabel}</span>
            </div>
            <input
              type="range"
              className="ts-thumb ts-indigo"
              min="0" max="24" step="0.5" value={skyTime}
              onChange={(e) => setSkyTime(Number(e.target.value))}
              style={{
                ...sliderBase,
                background: `linear-gradient(to right, #a5b4fc ${pct(skyTime, 0, 24)}, rgba(255,255,255,0.07) ${pct(skyTime, 0, 24)})`,
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '5px' }}>
              {SKY_TICKS.map((t) => (
                <span key={t} style={{ fontFamily: "'DM Mono', monospace", fontSize: '10px', color: '#475569' }}>{t}</span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
