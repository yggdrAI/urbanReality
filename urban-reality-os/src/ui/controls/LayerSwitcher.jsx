import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useMapStore from '../../store/useMapStore';

const CLICK_DEBOUNCE_MS = 120;

let _layerControlStyleInjected = false;
function ensureLayerControlStyles() {
  if (_layerControlStyleInjected || typeof document === 'undefined') return;
  _layerControlStyleInjected = true;
  const style = document.createElement('style');
  style.textContent = `
    .layer-hover-control {
      position: fixed;
      left: 20px;
      bottom: 20px;
      z-index: 20;
      pointer-events: auto;
    }

    .layer-hover-shell {
      position: relative;
      width: auto;
      height: auto;
      display: inline-flex;
      align-items: center;
      pointer-events: auto;
    }

    .layer-trigger {
      width: 52px;
      height: 52px;
      border-radius: 14px;
      border: 1px solid rgba(255,255,255,0.08);
      background: rgba(20, 25, 40, 0.55);
      backdrop-filter: blur(16px) saturate(140%);
      -webkit-backdrop-filter: blur(16px) saturate(140%);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #dbeafe;
      cursor: pointer;
      transition: all 0.25s ease;
      box-shadow:
        0 10px 30px rgba(0,0,0,0.4),
        inset 0 1px 0 rgba(255,255,255,0.08);
      transform: translateZ(0);
      position: relative;
    }

    .layer-trigger:hover {
      border-color: rgba(96, 165, 250, 0.45);
      box-shadow: 0 0 0 1px rgba(96, 165, 250, 0.28), 0 12px 34px rgba(6, 40, 72, 0.45);
    }

    .layer-trigger.is-open {
      transform: scale(1.02);
      animation: layer-pulse 2.4s ease-in-out infinite;
    }

    .layer-trigger svg {
      transition: transform 0.25s ease, filter 0.25s ease;
      filter: drop-shadow(0 0 5px rgba(125, 211, 252, 0.35));
    }

    .layer-trigger.is-open svg {
      transform: rotate(8deg);
      filter: drop-shadow(0 0 10px rgba(56, 189, 248, 0.55));
    }

    .layer-tooltip {
      position: absolute;
      left: 50%;
      bottom: calc(100% + 10px);
      transform: translateX(-50%) translateY(4px);
      opacity: 0;
      pointer-events: none;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #dbeafe;
      background: rgba(8, 14, 28, 0.92);
      border: 1px solid rgba(148, 163, 184, 0.25);
      border-radius: 8px;
      padding: 5px 8px;
      transition: all 0.2s ease;
      white-space: nowrap;
      box-shadow: 0 8px 20px rgba(0,0,0,0.3);
    }

    .layer-trigger:hover .layer-tooltip {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }

    .layer-expand-panel {
      position: absolute;
      left: calc(100% + 8px);
      top: 50%;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      border-radius: 16px;
      backdrop-filter: blur(22px) saturate(140%);
      -webkit-backdrop-filter: blur(22px) saturate(140%);
      background: rgba(15, 20, 35, 0.55);
      border: 1px solid rgba(255,255,255,0.06);
      box-shadow:
        0 18px 60px rgba(0,0,0,0.55),
        inset 0 1px 0 rgba(255,255,255,0.08),
        inset 0 -1px 0 rgba(255,255,255,0.03);
      max-width: min(430px, calc(100vw - 420px));
      overflow-x: auto;
      scrollbar-width: none;
      transition: transform 0.22s ease, opacity 0.22s ease;
      transform: translateY(-50%) translateX(-10px) scale(0.95);
      opacity: 0;
      pointer-events: none;
      visibility: hidden;
      will-change: transform, opacity;
    }

    .layer-expand-panel::before {
      content: '';
      position: absolute;
      left: -12px;
      top: 0;
      bottom: 0;
      width: 12px;
    }

    .layer-expand-panel::after {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: inherit;
      pointer-events: none;
      background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.03'/%3E%3C/svg%3E");
      opacity: 0.9;
    }

    .layer-expand-panel::-webkit-scrollbar { display: none; }

    .layer-expand-panel.is-open {
      transform: translateY(-50%) translateX(0) scale(1);
      opacity: 1;
      pointer-events: auto;
      visibility: visible;
    }

    .layer-card {
      width: 62px;
      min-width: 62px;
      height: 62px;
      border-radius: 12px;
      overflow: hidden;
      cursor: pointer;
      user-select: none;
      transition: all 0.18s ease;
      background: rgba(255,255,255,0.06);
      border: 1px solid rgba(255,255,255,0.10);
      box-shadow: 0 8px 18px rgba(0,0,0,0.22);
      display: flex;
      flex-direction: column;
      transform: translateZ(0);
      position: relative;
    }

    .layer-card:hover {
      transform: scale(1.06) translateZ(0);
      border-color: rgba(125, 211, 252, 0.35);
      box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.28), 0 10px 24px rgba(3, 21, 43, 0.4);
    }
    .layer-card:active { transform: scale(1.02) translateZ(0); }

    .layer-card.active {
      border: 1px solid rgba(56, 189, 248, 0.6);
      box-shadow:
        0 0 16px rgba(56,189,248,0.6),
        0 0 0 1px rgba(56,189,248,0.3);
      transform: scale(1.08) translateZ(0);
      background: rgba(56, 189, 248, 0.18);
    }

    .layer-card.active::after {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: inherit;
      box-shadow: inset 0 0 12px rgba(56,189,248,0.4);
      pointer-events: none;
    }

    .layer-card[aria-disabled="true"] {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .layer-card[aria-disabled="true"]:hover {
      transform: scale(1.0) translateZ(0);
    }

    .layer-card__preview {
      height: 100%;
      width: 100%;
      position: relative;
      background: rgba(255,255,255,0.06);
    }

    .layer-card__preview img {
      height: 100%;
      width: 100%;
      object-fit: cover;
      display: block;
    }

    .layer-card.active .layer-card__preview img {
      filter: brightness(1.15) saturate(1.2);
    }

    .layer-card__label {
      height: 20px;
      display: flex;
      align-items: center;
      justify-content: center;
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 0.02em;
      color: rgba(226,232,240,0.9);
      text-shadow: 0 1px 10px rgba(0,0,0,0.35);
      padding: 0 4px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .layer-card__coming-soon {
      position: absolute;
      top: 6px;
      right: 6px;
      padding: 2px 4px;
      font-size: 8px;
      border-radius: 6px;
      background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(148, 163, 184, 0.25);
      color: #cbd5e1;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    @keyframes layer-pulse {
      0% { box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35); }
      50% { box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.14), 0 10px 32px rgba(3, 21, 43, 0.45); }
      100% { box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35); }
    }

    @media (hover: none), (pointer: coarse) {
      .layer-hover-control {
        left: 12px;
        bottom: 84px;
      }

      .layer-trigger:hover .layer-tooltip {
        opacity: 0;
      }

      .layer-expand-panel {
        max-width: calc(100vw - 88px);
      }
    }
  `;
  document.head.appendChild(style);
}

function svgDataUrl(svg) {
  // Encode safely for use in <img src="data:...">
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const PREVIEWS = {
  satellite: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#9a7b52"/>
          <stop offset="0.35" stop-color="#6b5a44"/>
          <stop offset="0.7" stop-color="#3f362b"/>
          <stop offset="1" stop-color="#b59a7e"/>
        </linearGradient>
      </defs>
      <rect width="160" height="90" fill="url(#g)"/>
      <g opacity="0.32">
        <circle cx="38" cy="36" r="20" fill="#2e7d32"/>
        <circle cx="112" cy="54" r="24" fill="#2e7d32"/>
        <circle cx="82" cy="26" r="16" fill="#2e7d32"/>
      </g>
      <g opacity="0.55">
        <path d="M-10 58 L170 42" stroke="#e7c08a" stroke-width="3"/>
        <path d="M-10 30 L170 54" stroke="#e7c08a" stroke-width="2"/>
      </g>
      <g opacity="0.18">
        <path d="M0 0H160V90H0Z" fill="none" stroke="#000" stroke-width="1"/>
        <path d="M0 18H160M0 36H160M0 54H160M0 72H160" stroke="#000"/>
        <path d="M32 0V90M64 0V90M96 0V90M128 0V90" stroke="#000"/>
      </g>
    </svg>
  `),
  terrain: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <defs>
        <linearGradient id="t" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#d5f0d5"/>
          <stop offset="0.35" stop-color="#9acb9a"/>
          <stop offset="0.7" stop-color="#5a8f5a"/>
          <stop offset="1" stop-color="#2f5a2f"/>
        </linearGradient>
      </defs>
      <rect width="160" height="90" fill="url(#t)"/>
      <g fill="none" stroke="#2f5a2f" stroke-width="2" opacity="0.55">
        <path d="M8 70 Q 30 50 56 60 T 104 62 T 152 50" />
        <path d="M6 80 Q 32 64 60 72 T 110 74 T 154 64" opacity="0.7"/>
        <path d="M12 58 Q 40 40 70 48 T 126 52 T 154 38" opacity="0.5"/>
      </g>
    </svg>
  `),
  traffic: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <rect width="160" height="90" fill="#0b1226"/>
      <g stroke="#24324a" stroke-width="10" opacity="0.85">
        <line x1="80" y1="-8" x2="80" y2="98"/>
        <line x1="-8" y1="45" x2="168" y2="45"/>
      </g>
      <g stroke-linecap="round" stroke-width="12" opacity="0.95">
        <line x1="80" y1="-2" x2="80" y2="35" stroke="#22c55e"/>
        <line x1="80" y1="55" x2="80" y2="92" stroke="#eab308"/>
        <line x1="5" y1="45" x2="55" y2="45" stroke="#dc2626"/>
        <line x1="105" y1="45" x2="155" y2="45" stroke="#22c55e"/>
      </g>
      <g opacity="0.25">
        <circle cx="120" cy="22" r="14" fill="#60a5fa"/>
      </g>
    </svg>
  `),
  drainage: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <rect width="160" height="90" fill="#0b1324"/>
      <g opacity="0.9" stroke-linecap="round" fill="none">
        <path d="M10 20 C35 35, 65 15, 90 30 S130 50, 150 40" stroke="#38bdf8" stroke-width="4"/>
        <path d="M8 55 C28 65, 54 48, 80 62 S126 78, 152 70" stroke="#60a5fa" stroke-width="3"/>
        <circle cx="40" cy="34" r="5" fill="#0ea5e9" stroke="#e2f3ff" stroke-width="1"/>
        <circle cx="96" cy="34" r="5" fill="#0ea5e9" stroke="#e2f3ff" stroke-width="1"/>
        <circle cx="62" cy="60" r="4" fill="#ef4444" stroke="#fecaca" stroke-width="1"/>
      </g>
    </svg>
  `),
  facilities: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <defs>
        <linearGradient id="f" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#0b1226"/>
          <stop offset="1" stop-color="#081022"/>
        </linearGradient>
      </defs>
      <rect width="160" height="90" fill="url(#f)"/>
      <g opacity="0.18" fill="#ffffff">
        <circle cx="34" cy="30" r="10"/>
        <circle cx="120" cy="26" r="8"/>
        <circle cx="98" cy="62" r="11"/>
      </g>
      <g transform="translate(66 22)">
        <rect x="0" y="0" width="28" height="28" rx="8" fill="#06b6d4" opacity="0.95"/>
        <path d="M12.5 6.5h3v6h6v3h-6v6h-3v-6h-6v-3h6z" fill="#ffffff"/>
      </g>
      <g opacity="0.55" stroke="#1f2a44" stroke-width="2">
        <path d="M34 30 L80 36" />
        <path d="M120 26 L94 36" />
        <path d="M98 62 L82 40" />
      </g>
    </svg>
  `),
  transit: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <rect width="160" height="90" fill="#0b1226"/>
      <g opacity="0.15" fill="#ffffff">
        <circle cx="30" cy="28" r="10"/><circle cx="130" cy="62" r="12"/>
      </g>
      <g fill="none" stroke-width="6" stroke-linecap="round" opacity="0.95">
        <path d="M20 70 C 45 40, 70 40, 90 55 C 110 70, 130 65, 145 40" stroke="#60a5fa"/>
        <path d="M18 26 C 42 18, 70 20, 92 30 C 112 40, 130 42, 148 34" stroke="#a78bfa" opacity="0.85"/>
      </g>
      <g fill="#ffffff" opacity="0.9">
        <circle cx="20" cy="70" r="4"/><circle cx="90" cy="55" r="4"/><circle cx="145" cy="40" r="4"/>
      </g>
    </svg>
  `),
  nasa: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <rect width="160" height="90" fill="#020617"/>
      <g opacity="0.6">
        <circle cx="30" cy="20" r="1.5" fill="#ffffff"/>
        <circle cx="70" cy="10" r="1" fill="#ffffff"/>
        <circle cx="120" cy="15" r="1.5" fill="#ffffff"/>
        <circle cx="150" cy="30" r="1" fill="#ffffff"/>
        <circle cx="10" cy="60" r="1" fill="#ffffff"/>
        <circle cx="90" cy="8" r="1" fill="#ffffff"/>
        <circle cx="140" cy="70" r="1.5" fill="#ffffff"/>
      </g>
      <circle cx="80" cy="45" r="28" fill="none" stroke="#1e3a5f" stroke-width="1.5" opacity="0.8"/>
      <circle cx="80" cy="45" r="20" fill="none" stroke="#1e3a5f" stroke-width="1" opacity="0.5"/>
      <circle cx="56" cy="32" r="7" fill="#ef4444" opacity="0.9"/>
      <circle cx="110" cy="55" r="6" fill="#3b82f6" opacity="0.9"/>
      <circle cx="75" cy="62" r="5" fill="#eab308" opacity="0.9"/>
      <circle cx="95" cy="28" r="4" fill="#f97316" opacity="0.9"/>
    </svg>
  `),
  airQuality: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <rect width="160" height="90" fill="#081022"/>
      <g opacity="0.85">
        <circle cx="40" cy="40" r="24" fill="#22c55e"/>
        <circle cx="80" cy="50" r="28" fill="#eab308"/>
        <circle cx="118" cy="36" r="22" fill="#ef4444"/>
      </g>
      <g opacity="0.45" stroke="#e2e8f0" stroke-width="1.2" fill="none">
        <path d="M12 70 C40 52, 72 84, 148 58"/>
      </g>
    </svg>
  `),
  co2: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <rect width="160" height="90" fill="#0b1324"/>
      <defs>
        <linearGradient id="c" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#38bdf8"/>
          <stop offset="0.55" stop-color="#fde047"/>
          <stop offset="1" stop-color="#ef4444"/>
        </linearGradient>
      </defs>
      <rect x="14" y="36" width="132" height="18" rx="9" fill="url(#c)" opacity="0.92"/>
      <g fill="#cbd5e1" opacity="0.9">
        <circle cx="26" cy="24" r="2"/><circle cx="132" cy="66" r="2"/>
      </g>
    </svg>
  `),
  wind: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <rect width="160" height="90" fill="#0b1324"/>
      <g stroke="#7dd3fc" stroke-width="3" stroke-linecap="round" fill="none" opacity="0.9">
        <path d="M14 26 C 40 12, 66 36, 94 24"/>
        <path d="M30 46 C 54 30, 82 58, 130 42"/>
        <path d="M12 66 C 40 52, 78 74, 146 62"/>
      </g>
      <g fill="#e2e8f0" opacity="0.8">
        <polygon points="94,24 88,20 89,27"/>
        <polygon points="130,42 124,38 125,45"/>
        <polygon points="146,62 140,58 141,65"/>
      </g>
    </svg>
  `),
};

const LayerCard = memo(function LayerCard({ id, label, active, previewSrc, onSelect, disabled = false }) {
  return (
    <button
      type="button"
      className={`layer-card${active ? ' active' : ''}`}
      onClick={() => {
        if (disabled) return;
        onSelect(id);
      }}
      aria-pressed={active}
      aria-disabled={disabled}
      title={disabled ? `${label} (coming soon)` : label}
    >
      <div className="layer-card__preview">
        <img src={previewSrc} alt="" loading="lazy" decoding="async" />
      </div>
      <div className="layer-card__label">{label}</div>
      {disabled && <span className="layer-card__coming-soon">Soon</span>}
    </button>
  );
});

const LayerSwitcher = memo(function LayerSwitcher({ mapStyle, layers, setLayers, setMapStyle }) {
  const lastClickRef = useRef(0);
  const collapseTimerRef = useRef(null);
  const [isPinnedOpen, setIsPinnedOpen] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isTouch, setIsTouch] = useState(false);
  const environmentSubLayers = useMapStore((s) => s.environmentSubLayers);
  const setEnvironmentMetric = useMapStore((s) => s.setEnvironmentMetric);
  const setEnvironmentSubLayers = useMapStore((s) => s.setEnvironmentSubLayers);

  ensureLayerControlStyles();

  const derivedActive = useMemo(() => {
    if (mapStyle === 'terrain') return 'terrain';
    if (mapStyle === 'satellite') return 'satellite';
    if (layers.airQuality) return 'airQuality';
    if (layers.co2Emissions) return 'co2';
    if (layers.windAdvection) return 'wind';
    if (layers.drainage) return 'drainage';
    if (layers.traffic) return 'traffic';
    if (layers.hospitals || layers.policeStations || layers.fireStations || layers.schools) return 'facilities';
    if (layers.nasaEvents) return 'nasa';
    return null;
  }, [mapStyle, layers]);

  // Requested state management shape — locally track selection for snappy UI,
  // but keep it in sync with the canonical store props.
  const [activeLayer, setActiveLayer] = useState(derivedActive);
  useEffect(() => {
    setActiveLayer(derivedActive);
  }, [derivedActive]);

  const items = useMemo(() => ([
    { id: 'satellite', label: 'Satellite', previewSrc: PREVIEWS.satellite },
    { id: 'terrain', label: 'Terrain', previewSrc: PREVIEWS.terrain },
    { id: 'airQuality', label: 'Air Quality', previewSrc: PREVIEWS.airQuality },
    { id: 'co2', label: 'CO2 Emissions', previewSrc: PREVIEWS.co2 },
    { id: 'wind', label: 'Wind Flow', previewSrc: PREVIEWS.wind },
    { id: 'drainage', label: 'Drainage', previewSrc: PREVIEWS.drainage },
    { id: 'traffic', label: 'Traffic', previewSrc: PREVIEWS.traffic },
    { id: 'transit', label: 'Transit', previewSrc: PREVIEWS.transit, disabled: true },
    { id: 'facilities', label: 'Facilities', previewSrc: PREVIEWS.facilities },
    { id: 'nasa', label: 'NASA Events', previewSrc: PREVIEWS.nasa },
  ]), []);

  const finalOpen = isTouch ? isPinnedOpen : isOpen;

  const applyLayer = useCallback((id) => {
    const now = performance.now();
    if (now - lastClickRef.current < CLICK_DEBOUNCE_MS) return;
    lastClickRef.current = now;

    if (id === 'terrain') {
      setMapStyle((mapStyle === 'terrain') ? 'default' : 'terrain');
      return;
    }
    if (id === 'satellite') {
      setMapStyle((mapStyle === 'satellite') ? 'default' : 'satellite');
      return;
    }
    if (id === 'traffic') {
      setLayers((prev) => ({ ...prev, traffic: !prev.traffic }));
      return;
    }
    if (id === 'airQuality') {
      setLayers((prev) => ({ ...prev, airQuality: !prev.airQuality, aqi: !prev.airQuality }));
      return;
    }
    if (id === 'co2') {
      setLayers((prev) => ({ ...prev, co2Emissions: !prev.co2Emissions }));
      return;
    }
    if (id === 'wind') {
      setLayers((prev) => ({ ...prev, windAdvection: !prev.windAdvection }));
      return;
    }
    if (id === 'drainage') {
      setLayers((prev) => ({ ...prev, drainage: !prev.drainage }));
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
      return;
    }
    if (id === 'nasa') {
      setLayers((prev) => ({ ...prev, nasaEvents: !prev.nasaEvents }));
      return;
    }
    // Transit is optional and not yet wired in this build.
  }, [layers.fireStations, layers.hospitals, layers.policeStations, layers.schools, mapStyle, setLayers, setMapStyle]);

  const handleSelect = useCallback((id) => {
    setActiveLayer(id);
    applyLayer(id);
  }, [applyLayer]);

  const isItemActive = useCallback((id) => {
    if (id === 'terrain') return mapStyle === 'terrain';
    if (id === 'satellite') return mapStyle === 'satellite';
    if (id === 'airQuality') return !!layers.airQuality;
    if (id === 'co2') return !!layers.co2Emissions;
    if (id === 'wind') return !!layers.windAdvection;
    if (id === 'traffic') return !!layers.traffic;
    if (id === 'drainage') return !!layers.drainage;
    if (id === 'facilities') return !!(layers.hospitals || layers.policeStations || layers.fireStations || layers.schools);
    if (id === 'nasa') return !!layers.nasaEvents;
    return activeLayer === id;
  }, [activeLayer, layers.airQuality, layers.co2Emissions, layers.windAdvection, layers.drainage, layers.fireStations, layers.hospitals, layers.nasaEvents, layers.policeStations, layers.schools, layers.traffic, mapStyle]);

  const pollutantOptions = useMemo(() => ([
    { key: 'aqi', label: 'AQI' },
    { key: 'pm25', label: 'PM2.5' },
    { key: 'pm10', label: 'PM10' },
    { key: 'no2', label: 'NO2' },
    { key: 'so2', label: 'SO2' },
    { key: 'o3', label: 'O3' },
  ]), []);

  const handlePollutantSelect = useCallback((metricKey) => {
    setEnvironmentMetric(metricKey);
    setEnvironmentSubLayers((prev) => {
      const next = {};
      for (const k of Object.keys(prev || {})) next[k] = false;
      next[metricKey] = true;
      return next;
    });
    if (!layers.airQuality) {
      setLayers((prev) => ({ ...prev, airQuality: true, aqi: true }));
    }
  }, [layers.airQuality, setEnvironmentMetric, setEnvironmentSubLayers, setLayers]);

  const getNextEnabledLayer = useCallback((direction) => {
    if (!items.length) return null;

    const currentIndex = Math.max(0, items.findIndex((item) => item.id === activeLayer));

    for (let offset = 1; offset <= items.length; offset += 1) {
      const nextIndex = (currentIndex + direction * offset + items.length) % items.length;
      const nextLayer = items[nextIndex];
      if (!nextLayer.disabled) {
        return nextLayer;
      }
    }

    return null;
  }, [activeLayer, items]);

  const handleScrollSwitch = useCallback((event) => {
    if (!finalOpen) return;

    event.preventDefault();

    const nextLayer = getNextEnabledLayer(event.deltaY > 0 ? 1 : -1);
    if (nextLayer) {
      handleSelect(nextLayer.id);
    }
  }, [finalOpen, getNextEnabledLayer, handleSelect]);

  const handleKeyDown = useCallback((event) => {
    if (!finalOpen) return;

    const isLayerCycleKey = event.key.toLowerCase() === 'l';
    if (!isLayerCycleKey) return;

    event.preventDefault();

    const nextLayer = getNextEnabledLayer(event.shiftKey ? -1 : 1);
    if (nextLayer) {
      handleSelect(nextLayer.id);
    }
  }, [finalOpen, getNextEnabledLayer, handleSelect]);

  const clearCollapseTimer = useCallback(() => {
    if (collapseTimerRef.current) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
  }, []);

  const openPanel = useCallback(() => {
    if (isTouch) return;
    clearCollapseTimer();
    setIsOpen(true);
  }, [clearCollapseTimer, isTouch]);

  const closePanel = useCallback(() => {
    if (isTouch) return;
    clearCollapseTimer();
    collapseTimerRef.current = window.setTimeout(() => {
      setIsOpen(false);
    }, 180);
  }, [clearCollapseTimer, isTouch]);

  const handleIconHover = useCallback(() => {
    openPanel();
  }, [openPanel]);

  const handleIconLeave = useCallback(() => {
    closePanel();
  }, [closePanel]);

  const handlePanelEnter = useCallback(() => {
    openPanel();
  }, [openPanel]);

  const handlePanelLeave = useCallback(() => {
    closePanel();
  }, [closePanel]);

  const handleTriggerClick = useCallback(() => {
    clearCollapseTimer();
    setIsPinnedOpen((prev) => {
      const next = !prev;
      if (!next) setIsOpen(false);
      return next;
    });
    if (!isTouch) setIsOpen(true);
  }, [clearCollapseTimer, isTouch]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const media = window.matchMedia('(hover: none), (pointer: coarse)');
    const syncTouchMode = () => {
      const touchMode = media.matches;
      setIsTouch(touchMode);
      if (touchMode) {
        setIsOpen(false);
      }
    };

    syncTouchMode();
    if (media.addEventListener) media.addEventListener('change', syncTouchMode);
    else media.addListener(syncTouchMode);

    return () => {
      if (media.removeEventListener) media.removeEventListener('change', syncTouchMode);
      else media.removeListener(syncTouchMode);
    };
  }, []);

  useEffect(() => {
    if (!isTouch || !isPinnedOpen) return;
    const handleOutsidePointer = (event) => {
      const root = document.querySelector('.layer-hover-control');
      if (!root) return;
      if (!root.contains(event.target)) {
        setIsPinnedOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    return () => document.removeEventListener('pointerdown', handleOutsidePointer);
  }, [isPinnedOpen, isTouch]);

  useEffect(() => () => clearCollapseTimer(), [clearCollapseTimer]);

  return (
    <div
      className="layer-hover-control"
      aria-label="Map layers"
    >
      <div className="layer-hover-shell">
        <button
          type="button"
          className={`layer-trigger${finalOpen ? ' is-open' : ''}`}
          aria-expanded={finalOpen}
          aria-label="Layers"
          title="Layers"
          onClick={handleTriggerClick}
          onWheel={handleScrollSwitch}
          onKeyDown={handleKeyDown}
          onMouseEnter={handleIconHover}
          onMouseLeave={handleIconLeave}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 3L3 7.5L12 12L21 7.5L12 3Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
            <path d="M3 12L12 16.5L21 12" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
            <path d="M3 16.5L12 21L21 16.5" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
          </svg>
          <span className="layer-tooltip">Layers</span>
        </button>

        <div
          className={`layer-expand-panel${finalOpen ? ' is-open' : ''}`}
          onMouseEnter={handlePanelEnter}
          onMouseLeave={handlePanelLeave}
        >
        {items.map((item) => (
          <LayerCard
            key={item.id}
            id={item.id}
            label={item.label}
            previewSrc={item.previewSrc}
            active={isItemActive(item.id)}
            disabled={!!item.disabled}
            onSelect={handleSelect}
          />
        ))}
        {layers.airQuality && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              paddingLeft: 8,
              marginLeft: 2,
              borderLeft: '1px solid rgba(148,163,184,0.24)',
            }}
          >
            {pollutantOptions.map((opt) => {
              const active = Boolean(environmentSubLayers?.[opt.key]);
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => handlePollutantSelect(opt.key)}
                  style={{
                    border: active ? '1px solid rgba(56,189,248,0.72)' : '1px solid rgba(148,163,184,0.3)',
                    borderRadius: 10,
                    background: active ? 'rgba(56,189,248,0.18)' : 'rgba(15,23,42,0.45)',
                    color: active ? '#e0f2fe' : '#cbd5e1',
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '6px 8px',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}
        </div>
      </div>
    </div>
  );
});

export default LayerSwitcher;
