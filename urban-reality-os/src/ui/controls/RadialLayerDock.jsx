import { memo, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import useMapStore from '../../store/useMapStore';
import LayerInteractionEngine from '../../engines/LayerInteractionEngine';

const ROOT_CLASS = 'radial-layer-dock';

const BASE_ITEMS = Object.freeze([
  { id: 'satellite', label: 'Satellite', icon: '🛰' },
  { id: 'terrain', label: 'Terrain', icon: '⛰' },
  { id: 'traffic', label: 'Traffic', icon: '🚦' },
  { id: 'facilities', label: 'Facilities', icon: '🏥' },
  { id: 'environment', label: 'Environment', icon: '🌿' },
]);

const ENV_ITEMS = Object.freeze([
  { id: 'aqi', label: 'AQI', angleClass: 'angle-aqi', toneClass: 'tone-aqi' },
  { id: 'co2', label: 'CO2', angleClass: 'angle-co2', toneClass: 'tone-co2' },
  { id: 'o2', label: 'O2', angleClass: 'angle-o2', toneClass: 'tone-o2' },
  { id: 'temperature', label: 'Temp', angleClass: 'angle-temp', toneClass: 'tone-temp' },
  { id: 'humidity', label: 'Humidity', angleClass: 'angle-humidity', toneClass: 'tone-humidity' },
]);

const SELECT_ALL_FALSE = Object.freeze({ aqi: false, pm25: false, pm10: false, no2: false, so2: false, o3: false });

let _stylesInjected = false;
function ensureStyles() {
  if (_stylesInjected || typeof document === 'undefined') return;
  _stylesInjected = true;
  const style = document.createElement('style');
  style.textContent = `
    .radial-layer-dock {
      position: fixed;
      left: 18px;
      bottom: 18px;
      z-index: 26;
      pointer-events: auto;
      user-select: none;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }

    .radial-layer-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px;
      border-radius: 16px;
      background: rgba(11, 18, 36, 0.58);
      border: 1px solid rgba(148, 163, 184, 0.26);
      backdrop-filter: blur(14px) saturate(130%);
      box-shadow: 0 12px 30px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.07);
      transform: translateZ(0);
    }

    .radial-layer-button {
      width: 58px;
      height: 58px;
      border-radius: 14px;
      border: 1px solid rgba(255,255,255,0.18);
      background: rgba(15,23,42,0.58);
      color: #e2e8f0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 23px;
      cursor: pointer;
      transition: transform 170ms ease-out, box-shadow 170ms ease-out, border-color 170ms ease-out, background 170ms ease-out;
      transform: translateZ(0);
      will-change: transform;
      position: relative;
      outline: none;
    }

    .radial-layer-button:focus-visible {
      box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.8), 0 8px 18px rgba(15, 23, 42, 0.45);
    }

    .radial-layer-button:hover {
      transform: translateY(-2px) scale(1.03);
      border-color: rgba(125, 211, 252, 0.68);
      box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.3), 0 10px 22px rgba(8, 27, 48, 0.48);
    }

    .radial-layer-button.active {
      border-color: rgba(56, 189, 248, 0.88);
      background: rgba(30, 64, 175, 0.35);
      box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.4), 0 0 20px rgba(56, 189, 248, 0.25);
      color: #eff6ff;
    }

    .radial-layer-button.environment {
      background: linear-gradient(140deg, rgba(16,185,129,0.3) 0%, rgba(14,165,233,0.28) 100%);
      border-color: rgba(16,185,129,0.62);
    }

    .radial-label {
      position: absolute;
      bottom: -22px;
      left: 50%;
      transform: translateX(-50%);
      font-size: 10px;
      font-weight: 700;
      color: rgba(226,232,240,0.82);
      pointer-events: none;
      white-space: nowrap;
    }

    .radial-submenu {
      position: absolute;
      left: calc(100% - 38px);
      bottom: calc(100% - 22px);
      width: 220px;
      height: 170px;
      pointer-events: none;
      contain: layout paint;
      transform: translateZ(0);
    }

    .radial-submenu.open {
      pointer-events: auto;
    }

    .radial-item {
      position: absolute;
      left: 0;
      bottom: 0;
      width: 50px;
      height: 50px;
      border-radius: 50%;
      border: 1px solid rgba(255,255,255,0.25);
      background: rgba(15, 23, 42, 0.7);
      color: #f8fafc;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.01em;
      cursor: pointer;
      transform: translate(0px, 0px) scale(0.5);
      opacity: 0;
      transition-property: transform, opacity, box-shadow, border-color;
      transition-duration: 190ms;
      transition-timing-function: cubic-bezier(0.16, 0.82, 0.26, 1);
      will-change: transform, opacity;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      outline: none;
    }

    .radial-item:focus-visible {
      box-shadow: 0 0 0 2px rgba(125, 211, 252, 0.88), 0 6px 14px rgba(15, 23, 42, 0.5);
    }

    .radial-item.open {
      opacity: 1;
      transform: translate(var(--tx), var(--ty)) scale(1);
      box-shadow: 0 8px 16px rgba(2, 6, 23, 0.4);
    }

    .radial-item.open:nth-child(1) { transition-delay: 0ms; }
    .radial-item.open:nth-child(2) { transition-delay: 20ms; }
    .radial-item.open:nth-child(3) { transition-delay: 40ms; }
    .radial-item.open:nth-child(4) { transition-delay: 60ms; }
    .radial-item.open:nth-child(5) { transition-delay: 80ms; }

    .radial-item:hover {
      border-color: rgba(255,255,255,0.86);
      transform: translate(var(--tx), var(--ty)) scale(1.08);
      box-shadow: 0 0 14px rgba(255,255,255,0.14), 0 10px 20px rgba(2, 6, 23, 0.5);
    }

    .radial-item.active { box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.78), 0 10px 20px rgba(2, 6, 23, 0.5); }

    .radial-item.angle-aqi { --tx: 78px; --ty: -66px; }
    .radial-item.angle-co2 { --tx: 102px; --ty: -32px; }
    .radial-item.angle-o2 { --tx: 106px; --ty: 4px; }
    .radial-item.angle-temp { --tx: 88px; --ty: 36px; }
    .radial-item.angle-humidity { --tx: 56px; --ty: 58px; }

    .radial-item.tone-aqi { background: linear-gradient(135deg, #16a34a 0%, #dc2626 100%); }
    .radial-item.tone-co2 { background: linear-gradient(135deg, #f59e0b 0%, #dc2626 100%); }
    .radial-item.tone-o2 { background: linear-gradient(135deg, #38bdf8 0%, #2563eb 100%); }
    .radial-item.tone-temp { background: linear-gradient(135deg, #facc15 0%, #f97316 100%); }
    .radial-item.tone-humidity { background: linear-gradient(135deg, #22d3ee 0%, #0ea5e9 100%); }

    @media (hover: none), (pointer: coarse) {
      .radial-layer-dock { left: 12px; bottom: 84px; }
    }
  `;
  document.head.appendChild(style);
}

function useInteractionSelector(selector) {
  return useSyncExternalStore(
    useCallback((cb) => LayerInteractionEngine.subscribeSelector(selector, cb), [selector]),
    useCallback(() => selector(LayerInteractionEngine.getState()), [selector]),
    useCallback(() => selector(LayerInteractionEngine.getState()), [selector])
  );
}

const LayerButton = memo(function LayerButton({ item, active, onPointerEnter, onPointerLeave, onPointerDown, onPointerUp, onClick, onKeyDown }) {
  const className = item.id === 'environment'
    ? `radial-layer-button environment${active ? ' active' : ''}`
    : `radial-layer-button${active ? ' active' : ''}`;
  return (
    <button
      type="button"
      className={className}
      aria-label={item.label}
      aria-pressed={active}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      <span aria-hidden="true">{item.icon}</span>
      <span className="radial-label">{item.label}</span>
    </button>
  );
});

const RadialItem = memo(function RadialItem({ item, open, active, onActivate, onKeyDown, itemRef }) {
  const className = `radial-item ${item.angleClass} ${item.toneClass}${open ? ' open' : ''}${active ? ' active' : ''}`;
  return (
    <button
      ref={itemRef}
      type="button"
      role="menuitem"
      className={className}
      aria-label={item.label}
      aria-pressed={active}
      onClick={onActivate}
      onKeyDown={onKeyDown}
    >
      {item.label}
    </button>
  );
});

const RadialMenu = memo(function RadialMenu({ open, activeLayer, onActivate, onEnter, onLeave, itemRefs, onItemKeyDown }) {
  return (
    <div
      className={`radial-submenu${open ? ' open' : ''}`}
      role="menu"
      aria-label="Environment sub layers"
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
    >
      {ENV_ITEMS.map((item, idx) => (
        <RadialItem
          key={item.id}
          item={item}
          open={open}
          active={activeLayer === item.id}
          onActivate={onActivate[item.id]}
          onKeyDown={onItemKeyDown}
          itemRef={itemRefs.current[idx]}
        />
      ))}
    </div>
  );
});

const RadialLayerDock = memo(function RadialLayerDock({ mapStyle, layers, setLayers, setMapStyle }) {
  ensureStyles();

  const expandedMenu = useInteractionSelector((s) => s.expandedMenu);
  const activeInteractionLayer = useInteractionSelector((s) => s.activeLayer);

  const setEnvironmentMetric = useMapStore((s) => s.setEnvironmentMetric);
  const setEnvironmentSubLayers = useMapStore((s) => s.setEnvironmentSubLayers);

  const rootRef = useRef(null);
  const itemRefs = useRef(ENV_ITEMS.map(() => ({ current: null })));
  const longPressRef = useRef(null);
  const coarseRef = useRef(false);

  useEffect(() => {
    LayerInteractionEngine.bindRoot(rootRef.current);
    return () => LayerInteractionEngine.bindRoot(null);
  }, []);

  useEffect(() => {
    return () => {
      if (longPressRef.current) {
        clearTimeout(longPressRef.current);
        longPressRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(hover: none), (pointer: coarse)');
    const sync = () => { coarseRef.current = mq.matches; };
    sync();
    if (mq.addEventListener) mq.addEventListener('change', sync);
    else mq.addListener(sync);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', sync);
      else mq.removeListener(sync);
    };
  }, []);

  const activateEnvironment = useCallback((type) => {
    const nextSub = { ...SELECT_ALL_FALSE, aqi: type === 'aqi', pm25: type === 'pm25', pm10: type === 'pm10', no2: type === 'no2', so2: type === 'so2', o3: type === 'o3' };

    if (type === 'co2') {
      setLayers((prev) => ({ ...prev, co2Emissions: true, airQuality: false, aqi: false }));
      setEnvironmentMetric('co2');
    } else if (type === 'o2' || type === 'temperature' || type === 'humidity') {
      setLayers((prev) => ({ ...prev, airQuality: true, aqi: true }));
      setEnvironmentMetric(type);
      setEnvironmentSubLayers(nextSub);
    } else {
      setLayers((prev) => ({ ...prev, airQuality: true, aqi: true }));
      setEnvironmentMetric(type);
      setEnvironmentSubLayers(nextSub);
    }

    LayerInteractionEngine.activateLayer(type);
  }, [setEnvironmentMetric, setEnvironmentSubLayers, setLayers]);

  const activationMap = useMemo(() => ({
    aqi: () => activateEnvironment('aqi'),
    co2: () => activateEnvironment('co2'),
    o2: () => activateEnvironment('o2'),
    temperature: () => activateEnvironment('temperature'),
    humidity: () => activateEnvironment('humidity'),
  }), [activateEnvironment]);

  const handleBaseClick = useCallback((id) => {
    if (id === 'satellite') {
      setMapStyle(mapStyle === 'satellite' ? 'default' : 'satellite');
      LayerInteractionEngine.activateLayer('satellite');
      return;
    }
    if (id === 'terrain') {
      setMapStyle(mapStyle === 'terrain' ? 'default' : 'terrain');
      LayerInteractionEngine.activateLayer('terrain');
      return;
    }
    if (id === 'traffic') {
      setLayers((prev) => ({ ...prev, traffic: !prev.traffic }));
      LayerInteractionEngine.activateLayer('traffic');
      return;
    }
    if (id === 'facilities') {
      const enabled = layers.hospitals || layers.policeStations || layers.fireStations || layers.schools;
      setLayers((prev) => ({
        ...prev,
        hospitals: !enabled,
        policeStations: !enabled,
        fireStations: !enabled,
        schools: !enabled,
      }));
      LayerInteractionEngine.activateLayer('facilities');
      return;
    }
    if (id === 'environment') {
      LayerInteractionEngine.toggleMenu('environment');
    }
  }, [layers.fireStations, layers.hospitals, layers.policeStations, layers.schools, mapStyle, setLayers, setMapStyle]);

  const handleEnvironmentKey = useCallback((event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      LayerInteractionEngine.toggleMenu('environment');
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      LayerInteractionEngine.onMenuEnter('environment');
      const first = itemRefs.current[0]?.current;
      if (first && typeof first.focus === 'function') first.focus();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      LayerInteractionEngine.closeAll();
    }
  }, []);

  const handleSubKeyDown = useCallback((event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      LayerInteractionEngine.closeAll();
      return;
    }
    const index = itemRefs.current.findIndex((x) => x.current === event.currentTarget);
    if (index < 0) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = itemRefs.current[(index + 1) % itemRefs.current.length]?.current;
      if (next) next.focus();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = itemRefs.current[(index - 1 + itemRefs.current.length) % itemRefs.current.length]?.current;
      if (prev) prev.focus();
    }
  }, []);

  const isOpen = expandedMenu === 'environment';

  return (
    <div ref={rootRef} className={ROOT_CLASS}>
      <div className="radial-layer-bar" role="toolbar" aria-label="Map Layers">
        {BASE_ITEMS.map((item) => {
          const active =
            (item.id === 'satellite' && mapStyle === 'satellite') ||
            (item.id === 'terrain' && mapStyle === 'terrain') ||
            (item.id === 'traffic' && layers.traffic) ||
            (item.id === 'facilities' && (layers.hospitals || layers.policeStations || layers.fireStations || layers.schools)) ||
            (item.id === 'environment' && (layers.airQuality || layers.co2Emissions || layers.windAdvection || activeInteractionLayer === 'environment'));

          const onEnter = () => LayerInteractionEngine.onLayerEnter(item.id);
          const onLeave = () => LayerInteractionEngine.onLayerLeave(item.id);
          const onClick = () => handleBaseClick(item.id);
          const onKeyDown = item.id === 'environment' ? handleEnvironmentKey : undefined;
          const onPointerDown = item.id === 'environment'
            ? () => {
              if (!coarseRef.current) return;
              if (longPressRef.current) clearTimeout(longPressRef.current);
              longPressRef.current = setTimeout(() => {
                LayerInteractionEngine.onMenuEnter('environment');
                longPressRef.current = null;
              }, 380);
            }
            : undefined;
          const onPointerUp = item.id === 'environment'
            ? () => {
              if (longPressRef.current) {
                clearTimeout(longPressRef.current);
                longPressRef.current = null;
              }
            }
            : undefined;

          return (
            <LayerButton
              key={item.id}
              item={item}
              active={active}
              onPointerEnter={onEnter}
              onPointerLeave={onLeave}
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onClick={onClick}
              onKeyDown={onKeyDown}
            />
          );
        })}

        <RadialMenu
          open={isOpen}
          activeLayer={activeInteractionLayer}
          onActivate={activationMap}
          onEnter={() => LayerInteractionEngine.onMenuEnter('environment')}
          onLeave={() => LayerInteractionEngine.onMenuLeave('environment')}
          itemRefs={itemRefs}
          onItemKeyDown={handleSubKeyDown}
        />
      </div>
    </div>
  );
});

export default RadialLayerDock;
