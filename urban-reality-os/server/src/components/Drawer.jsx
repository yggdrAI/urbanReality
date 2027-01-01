import { memo, useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import useMapStore from '../store/useMapStore';
import { MEDIUM } from '../animations/motion';
import { AccountSection } from '../ui/components/AccountSection';
import {
  DEFAULT_AQI_STATION_ID,
  categoryColorFromAqi,
  categoryNameFromAqi,
  fetchAqiForecastHealth,
  fetchAqiStations,
  fetchStationForecastView,
  safeAqiNumber,
} from '../adapters/aqiForecastAdapter';

function formatAqi(value) {
  const n = safeAqiNumber(value);
  return n == null ? '—' : String(Math.round(n));
}

/**
 * Environmental Command Center — AQI-first navigation for Urban Reality OS.
 */
const Drawer = memo(function Drawer({ open, onClose, safeMode, setSafeMode, onAction, onRequestLogin }) {
  const mapStyle = useMapStore((s) => s.mapStyle) || 'default';
  const visualPreset = useMapStore((s) => s.visualPreset) || 'reality';
  const displayQuality = useMapStore((s) => s.displayQuality) || 'standard';
  const aqiMode = useMapStore((s) => s.aqiMode);
  const timeline = useMapStore((s) => s.aqiTimelineSummary);
  const systemStatus = useMapStore((s) => s.aqiSystemStatus);
  const stationCountStore = useMapStore((s) => s.aqiForecastStations?.length || 0);

  const [units, setUnits] = useState(() => localStorage.getItem('units') || 'km');
  const [intelOpen, setIntelOpen] = useState(true);
  const [cityOpen, setCityOpen] = useState(false);
  const [placesOpen, setPlacesOpen] = useState(false);
  const [systemOpen, setSystemOpen] = useState(false);
  const [brief, setBrief] = useState(null);
  const [briefLoading, setBriefLoading] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  // Live NCR brief when drawer opens (station card + station count)
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const controller = new AbortController();
    (async () => {
      setBriefLoading(true);
      try {
        const [stations, view, health] = await Promise.all([
          fetchAqiStations({ signal: controller.signal, timeoutMs: 20000 }).catch(() => []),
          fetchStationForecastView(DEFAULT_AQI_STATION_ID, { signal: controller.signal, timeoutMs: 90000 }).catch(() => null),
          fetchAqiForecastHealth({ signal: controller.signal, timeoutMs: 12000 }).catch(() => null),
        ]);
        if (!alive) return;
        if (stations?.length) {
          useMapStore.getState().setAqiForecastStations?.(stations);
        }
        const h6 = safeAqiNumber(view?.keyForecasts?.h6?.predicted_aqi);
        const h12 = safeAqiNumber(view?.keyForecasts?.h12?.predicted_aqi);
        const h24 = safeAqiNumber(view?.keyForecasts?.h24?.predicted_aqi);
        const current = safeAqiNumber(view?.currentAqi);
        let trend = null;
        if (current != null && h12 != null && current > 0) {
          trend = ((h12 - current) / current) * 100;
        }
        const src = String(view?.currentSource || '');
        const cpcbLive = /cpcb/i.test(src) && !/not live|historical/i.test(src);
        const cams = /cams|open-meteo/i.test(src);
        setBrief({
          current,
          category: view?.aqiCategory || categoryNameFromAqi(current),
          stationCount: stations?.length || stationCountStore || null,
          statusLabel: view?.statusLabel || null,
          source: src,
          cpcbLive,
          cams,
          h6,
          h12,
          h24,
          trend,
          alert: view?.decision?.alert || null,
          insight: view?.decision?.insight || null,
          apiOk: !!health,
          model: health?.production_model || 'lightgbm',
        });
      } finally {
        if (alive) setBriefLoading(false);
      }
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [open, stationCountStore]);

  const handleAction = useCallback((key) => {
    onAction?.(key);
    onClose();
  }, [onAction, onClose]);

  const regionalAvg = timeline?.byHorizon?.current ?? brief?.current;
  const displayAqi = regionalAvg ?? brief?.current;
  const displayCat = categoryNameFromAqi(displayAqi) || brief?.category || '—';
  const aqiColor = categoryColorFromAqi(displayAqi);
  const stationsN = brief?.stationCount || stationCountStore || timeline?.withData || '—';

  const sourceTone = brief?.cpcbLive
    ? { label: 'CPCB · LIVE', color: '#86efac' }
    : brief?.cams
      ? { label: 'CAMS · FALLBACK', color: '#fbbf24' }
      : systemStatus?.cpcb === 'connected'
        ? { label: 'CPCB · LIVE', color: '#86efac' }
        : systemStatus?.secondary === 'connected'
          ? { label: 'CAMS · FALLBACK', color: '#fbbf24' }
          : { label: briefLoading ? 'Loading sources…' : 'Source pending', color: '#94a3b8' };

  const pipeline = [
    ['CPCB', brief?.cpcbLive || systemStatus?.cpcb === 'connected'],
    ['CAMS', brief?.cams || systemStatus?.secondary === 'connected'],
    ['Weather', true],
    ['Forecast', brief?.apiOk || aqiMode],
  ];

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="aqi-nav-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={MEDIUM}
            onClick={onClose}
            style={{
              position: 'fixed', inset: 0, zIndex: 40,
              background: 'rgba(2,6,23,0.32)',
              pointerEvents: 'auto',
            }}
          />
          <motion.aside
            className="aqi-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Urban Reality environmental command center"
            initial={{ x: -24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -24, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
            style={{
              position: 'fixed',
              top: 12,
              left: 12,
              bottom: 12,
              width: 'min(380px, calc(100vw - 24px))',
              zIndex: 41,
              pointerEvents: 'auto',
              borderRadius: 16,
              border: '1px solid rgba(148,163,184,0.22)',
              background: 'rgba(8, 15, 32, 0.94)',
              backdropFilter: 'blur(18px)',
              boxShadow: '0 18px 48px rgba(0,0,0,0.45)',
              color: '#e2e8f0',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              fontFamily: 'system-ui, sans-serif',
            }}
          >
            {/* Header */}
            <div style={{
              flex: '0 0 auto',
              padding: '14px 16px 12px',
              borderBottom: '1px solid rgba(148,163,184,0.14)',
            }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: '0.04em' }}>URBAN REALITY OS</div>
                  <div style={{ color: '#7dd3fc', fontSize: 11, marginTop: 2, letterSpacing: '0.06em' }}>
                    NCR ENVIRONMENTAL INTELLIGENCE
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close navigation"
                  style={{ ...iconBtn, width: 34, height: 34 }}
                >
                  ×
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 11 }}>
                <span style={{
                  width: 7, height: 7, borderRadius: 99,
                  background: brief?.apiOk || aqiMode ? '#22c55e' : '#fbbf24',
                }}
                />
                <span style={{ color: '#cbd5e1', fontWeight: 700 }}>
                  {brief?.apiOk || aqiMode ? 'SYSTEM OPERATIONAL' : briefLoading ? 'CONNECTING…' : 'SYSTEM DEGRADED'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 8, flexWrap: 'wrap' }}>
                {pipeline.map(([name, on]) => (
                  <span key={name} style={{ fontSize: 10, color: '#94a3b8' }}>
                    <span style={{
                      display: 'inline-block', width: 6, height: 6, borderRadius: 99, marginRight: 4,
                      background: on ? '#22c55e' : '#64748b', verticalAlign: 'middle',
                    }}
                    />
                    {name}
                  </span>
                ))}
              </div>
            </div>

            <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '12px 14px 16px' }}>
              {/* NCR Air Intelligence card */}
              <div style={{
                borderRadius: 12,
                border: '1px solid rgba(56,189,248,0.28)',
                background: 'linear-gradient(165deg, rgba(14,165,233,0.14), rgba(15,23,42,0.55))',
                padding: '12px 14px',
                marginBottom: 12,
              }}>
                <div style={{ fontSize: 10, color: '#7dd3fc', letterSpacing: '0.1em', fontWeight: 700 }}>
                  NCR AIR INTELLIGENCE
                </div>
                <div style={{ fontSize: 40, fontWeight: 800, lineHeight: 1.05, color: aqiColor, marginTop: 6 }}>
                  {briefLoading && displayAqi == null ? '…' : formatAqi(displayAqi)}
                </div>
                <div style={{ fontSize: 12, fontWeight: 700, color: aqiColor, textTransform: 'uppercase', marginTop: 2 }}>
                  {displayCat}
                </div>
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 8 }}>
                  {stationsN} monitoring stations
                </div>
                <div style={{ fontSize: 11, color: sourceTone.color, marginTop: 4 }}>
                  ● {sourceTone.label}
                </div>

                {(brief?.h6 != null || brief?.h12 != null || brief?.h24 != null) && (
                  <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(148,163,184,0.16)' }}>
                    <div style={{ fontSize: 10, color: '#64748b', letterSpacing: '0.06em', marginBottom: 6 }}>FORECAST</div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
                      {[
                        ['+6h', brief.h6],
                        ['+12h', brief.h12],
                        ['+24h', brief.h24],
                      ].map(([label, val]) => (
                        <div key={label} style={{ background: 'rgba(2,6,23,0.35)', borderRadius: 8, padding: '6px 8px' }}>
                          <div style={{ fontSize: 9, color: '#64748b' }}>{label}</div>
                          <div style={{ fontSize: 15, fontWeight: 800, color: categoryColorFromAqi(val) }}>{formatAqi(val)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {brief?.trend != null && (
                  <div style={{
                    fontSize: 11,
                    marginTop: 10,
                    color: brief.trend >= 0 ? '#fbbf24' : '#86efac',
                  }}>
                    {brief.trend >= 0 ? '↗' : '↘'}{' '}
                    {brief.trend >= 0 ? 'Deterioration' : 'Improvement'} expected over next 12 hours
                    ({brief.trend >= 0 ? '+' : ''}{brief.trend.toFixed(0)}%)
                  </div>
                )}

                {brief?.alert && (
                  <div style={{
                    marginTop: 10,
                    padding: 8,
                    borderRadius: 8,
                    border: '1px solid rgba(248,113,113,0.4)',
                    background: 'rgba(127,29,29,0.28)',
                    fontSize: 11,
                  }}>
                    <div style={{ fontWeight: 700, color: '#fecaca' }}>
                      {brief.alert.title || 'FORECAST ALERT'}
                    </div>
                    <div style={{ color: '#fee2e2', marginTop: 3 }}>
                      Poor AQI expected within ~{brief.alert.hoursAhead}h
                      ({formatAqi(brief.alert.predictedAqi)})
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => handleAction('aqi-forecast')}
                  style={{
                    marginTop: 12,
                    width: '100%',
                    border: '1px solid rgba(56,189,248,0.55)',
                    background: 'rgba(14,165,233,0.22)',
                    color: '#e0f2fe',
                    borderRadius: 9,
                    padding: '10px 12px',
                    fontSize: 12,
                    fontWeight: 800,
                    letterSpacing: '0.04em',
                    cursor: 'pointer',
                  }}
                >
                  OPEN FORECAST →
                </button>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 8 }}>
                  <button type="button" onClick={() => handleAction('aqi-hotspots')} style={quickBtn}>HOTSPOTS</button>
                  <button type="button" onClick={() => handleAction('aqi-overview')} style={quickBtn}>OVERVIEW</button>
                </div>
              </div>

              <Collapsible
                title="INTELLIGENCE"
                open={intelOpen}
                onToggle={() => setIntelOpen((v) => !v)}
              >
                <NavItem label="City Overview" onClick={() => handleAction('city')} />
                <NavItem label="Analytics" onClick={() => handleAction('analytics')} />
                <NavItem label="Infrastructure" onClick={() => handleAction('infrastructure')} />
                <NavItem label="Emergency Intelligence" onClick={() => handleAction('emergency')} />
                <NavItem active={aqiMode} label="AQI Overview" onClick={() => handleAction('aqi-overview')} />
                <NavItem active={aqiMode} label="AQI Forecast" onClick={() => handleAction('aqi-forecast')} />
                <NavItem label="Pollution Hotspots" onClick={() => handleAction('aqi-hotspots')} />
                <NavItem label="Environmental Intelligence" onClick={() => handleAction('environment')} />
                <NavItem label="Fire Activity" onClick={() => handleAction('fire-activity')} />
              </Collapsible>

              <Collapsible
                title="CITY"
                open={cityOpen}
                onToggle={() => setCityOpen((v) => !v)}
              >
                <NavItem label="Digital Twin" onClick={() => handleAction('digital-twin')} />
                <NavItem label="City Issues & AI" onClick={() => handleAction('city-issues')} />
                <NavItem label="Layer Explorer" onClick={() => handleAction('layer-explorer')} />
                <NavItem label="Run City Simulation" onClick={() => handleAction('simulation')} />
              </Collapsible>

              <Collapsible
                title="PLACES"
                open={placesOpen}
                onToggle={() => setPlacesOpen((v) => !v)}
              >
                <NavItem label="Saved Places" onClick={() => handleAction('saved-places')} />
                <NavItem label="Recent Searches" onClick={() => handleAction('recent-searches')} />
              </Collapsible>

              <Collapsible
                title="SYSTEM"
                open={systemOpen}
                onToggle={() => setSystemOpen((v) => !v)}
              >
                <NavItem label="Data Sources & Status" onClick={() => handleAction('data-sources')} />
                <NavItem label="Settings" onClick={() => handleAction('settings')} />
                <div style={{ marginTop: 8 }}>
                  <label style={{ display: 'grid', gap: 4, fontSize: 11, color: '#94a3b8', marginBottom: 8 }}>
                    <span>Map mode</span>
                    <select
                      value={
                        visualPreset === 'night' || mapStyle === 'night' ? 'night'
                          : visualPreset === 'environment' ? 'environment'
                            : mapStyle === 'satellite' || visualPreset === 'satellite' ? 'satellite'
                              : mapStyle === 'terrain' ? 'terrain'
                                : 'reality'
                      }
                      onChange={(e) => {
                        const v = e.target.value;
                        import('../engines/MapVisualPresets').then(({ applyVisualPreset }) => {
                          applyVisualPreset(v);
                        });
                      }}
                      style={selectStyle}
                    >
                      <option value="reality">Reality</option>
                      <option value="satellite">Satellite</option>
                      <option value="terrain">Terrain</option>
                      <option value="environment">Environment</option>
                      <option value="night">Night</option>
                    </select>
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: 11, color: '#94a3b8', marginBottom: 8 }}>
                    <span>Display</span>
                    <select
                      value={displayQuality}
                      onChange={(e) => {
                        import('../engines/MapVisualPresets').then(({ applyDisplayQuality }) => {
                          applyDisplayQuality(e.target.value);
                        });
                      }}
                      style={selectStyle}
                    >
                      <option value="standard">Standard</option>
                      <option value="cinematic">Cinematic</option>
                      <option value="performance">Performance</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: '#cbd5e1' }}>
                    <span>Performance mode</span>
                    <input
                      type="checkbox"
                      checked={!!safeMode}
                      onChange={() => { setSafeMode(!safeMode); onAction?.('performance-mode'); }}
                    />
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: 11, color: '#94a3b8', marginTop: 8 }}>
                    <span>Units</span>
                    <select
                      value={units}
                      onChange={(e) => { setUnits(e.target.value); localStorage.setItem('units', e.target.value); }}
                      style={selectStyle}
                    >
                      <option value="km">Kilometers</option>
                      <option value="miles">Miles</option>
                    </select>
                  </label>
                </div>
                <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(148,163,184,0.12)' }}>
                  <div style={{ fontSize: 10, color: '#64748b', marginBottom: 6, letterSpacing: '0.06em' }}>ACCOUNT</div>
                  <AccountSection onRequestLogin={onRequestLogin} />
                </div>
              </Collapsible>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
});

function Collapsible({ title, open, onToggle, children }) {
  return (
    <section style={{ marginBottom: 10 }}>
      <button
        type="button"
        onClick={onToggle}
        style={{
          width: '100%',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          border: 'none',
          background: 'transparent',
          color: '#94a3b8',
          fontSize: 10,
          fontWeight: 700,
          letterSpacing: '0.1em',
          textTransform: 'uppercase',
          padding: '6px 2px',
          cursor: 'pointer',
        }}
      >
        <span>{title}</span>
        <span>{open ? '▾' : '▸'}</span>
      </button>
      {open && <div style={{ display: 'grid', gap: 5 }}>{children}</div>}
    </section>
  );
}

function NavItem({ label, onClick, active, muted }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        textAlign: 'left',
        borderRadius: 9,
        border: active ? '1px solid rgba(56,189,248,0.45)' : '1px solid rgba(255,255,255,0.08)',
        background: active ? 'rgba(14,165,233,0.16)' : 'rgba(255,255,255,0.03)',
        color: muted ? '#64748b' : '#e2e8f0',
        padding: '9px 11px',
        cursor: 'pointer',
        fontSize: 13,
        fontWeight: active ? 700 : 500,
      }}
    >
      <span style={{ opacity: 0.7, marginRight: 8 }}>{active ? '◉' : '○'}</span>
      {label}
    </button>
  );
}

const iconBtn = {
  textAlign: 'center',
  borderRadius: 9,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(255,255,255,0.03)',
  color: '#e2e8f0',
  cursor: 'pointer',
  fontSize: 18,
  lineHeight: 1,
};

const quickBtn = {
  border: '1px solid rgba(148,163,184,0.28)',
  background: 'rgba(15,23,42,0.55)',
  color: '#cbd5e1',
  borderRadius: 8,
  padding: '8px 6px',
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: '0.04em',
  cursor: 'pointer',
};

const selectStyle = {
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(15,23,42,0.9)',
  color: '#e2e8f0',
  padding: '6px 8px',
};

export default Drawer;
