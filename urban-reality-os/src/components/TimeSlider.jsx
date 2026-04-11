import useMapStore from '../store/useMapStore';
import { BASE_YEAR, MAX_YEAR } from '../constants/mapConstants';
import { simulationEngine } from '../engines/SimulationEngine';
import { useEffect, useState } from 'react';
import mapEngine from '../engines/MapEngine';

const pct = (val, min, max) =>
  `${Math.round(((val - min) / (max - min)) * 100)}%`;

const YEAR_TICKS = [BASE_YEAR, 2030, 2035, MAX_YEAR];
const SKY_TICKS = ['00:00', '06:00', '12:00', '18:00', '24:00'];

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
  const [skyTime, setSkyTime] = useState(12);

  useEffect(() => {
    simulationEngine.setYear(year, {
      population: macroData?.population?.value,
      populationGrowthRate: 0.019,
      infrastructureCapacity: 1.0,
      environmentIndex: 0.55,
      baseRisk: 0.28,
    });
  }, [year, macroData]);

  useEffect(() => { mapEngine.setTime(skyTime); }, [skyTime]);

  const skyLabel = `${Math.floor(skyTime)}:${String(Math.floor((skyTime % 1) * 60)).padStart(2, '0')}`;

  const monoVal = {
    fontFamily: "'DM Mono', monospace",
    fontSize: '24px',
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

  return (
    <>
      <style>{THUMB_CSS}</style>
      <div style={{
        background: 'rgba(6, 12, 28, 0.62)',
        border: '1px solid rgba(96, 165, 250, 0.12)',
        borderRadius: '14px',
        overflow: 'hidden',
        width: '100%', minWidth: '340px', maxWidth: '400px',
        backdropFilter: 'blur(28px)',
        WebkitBackdropFilter: 'blur(28px)',
        boxSizing: 'border-box',
      }}>

        {/* Header */}
        <div style={{
          background: 'rgba(37, 99, 235, 0.1)',
          borderBottom: '1px solid rgba(96, 165, 250, 0.08)',
          padding: '6px 12px',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
        }}>
          <div style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#60a5fa', opacity: 0.9 }} />
          <span style={{ fontFamily: "'DM Sans', sans-serif", fontSize: '10px', fontWeight: 600, letterSpacing: '0.14em', textTransform: 'uppercase', color: '#93c5fd' }}>
            Timeline
          </span>
        </div>

        <div style={{ padding: '10px 12px' }}>

          {/* Simulation Year */}
          <div style={{ marginBottom: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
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

          {/* Sky Time */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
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
