import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useMapStore from '../../store/useMapStore';
import { useEnvironmentLayerActions, useEnvironmentLayerStore } from '../../store/EnvironmentLayerStore';
import { applyVisualPreset } from '../../engines/MapVisualPresets';
import AqiLayersPanel from '../../components/AqiLayersPanel';

const CLICK_DEBOUNCE_MS = 120;
const ENV_RADIAL_ITEMS = Object.freeze([
  { key: 'wind', label: 'Wind', angle: -60 },
  { key: 'co2', label: 'CO2', angle: -20 },
  { key: 'o2', label: 'O2', angle: 20 },
]);

const RADIAL_MENU_WIDTH = 270;
const RADIAL_MENU_HEIGHT = 230;

const EMPTY_ENV_SUBLAYERS = Object.freeze({
  aqi: false,
  pm25: false,
  pm10: false,
  no2: false,
  so2: false,
  o3: false,
});

function radialOffset(angleDeg, radius = 100) {
  const rad = (Number(angleDeg) * Math.PI) / 180;
  const x = Math.cos(rad) * radius;
  const y = Math.sin(rad) * radius;
  return {
    x: Math.round(x),
    y: Math.round(-y),
  };
}

function renderEnvironmentGlyph(key) {
  if (key === 'wind') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 8h12a3 3 0 1 0-3-3" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M3 12h15a2.5 2.5 0 1 1-2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M3 16h9" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      </svg>
    );
  }

  if (key === 'co2') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7 18a4 4 0 0 1 0-8 5 5 0 0 1 9.4-1.6A3.5 3.5 0 1 1 18 18Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M11.2 9.7v4.6M9.1 11.1h4.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M17.2 11.3v2.4M16 12.5h2.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3c3.5 4 5.6 7 5.6 9.7A5.6 5.6 0 1 1 6.4 12.7C6.4 10 8.5 7 12 3Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9.8 13.5c.7 1.1 1.8 1.8 3.2 1.8 1.4 0 2.5-.7 3.2-1.8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function clampRadialPosition(top, left) {
  const minTop = 12;
  const minLeft = RADIAL_MENU_WIDTH / 2 + 12;
  const maxLeft = window.innerWidth - (RADIAL_MENU_WIDTH / 2) - 12;
  const maxTop = window.innerHeight - RADIAL_MENU_HEIGHT - 16;
  return {
    top: Math.max(minTop, Math.min(maxTop, top)),
    left: Math.max(minLeft, Math.min(maxLeft, left)),
  };
}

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
      overflow: visible;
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
      flex-wrap: nowrap;
      align-items: center;
      gap: 10px;
      padding: 6px 10px;
      border-radius: 16px;
      backdrop-filter: blur(22px) saturate(140%);
      -webkit-backdrop-filter: blur(22px) saturate(140%);
      background: rgba(15, 20, 35, 0.55);
      border: 1px solid rgba(255,255,255,0.06);
      box-shadow:
        0 18px 60px rgba(0,0,0,0.55),
        inset 0 1px 0 rgba(255,255,255,0.08),
        inset 0 -1px 0 rgba(255,255,255,0.03);
      width: min(460px, calc(100vw - 112px));
      max-width: min(460px, calc(100vw - 112px));
      min-height: 70px;
      scrollbar-width: none;
      transition: transform 0.22s ease, opacity 0.22s ease;
      transform: translateY(-50%) translateX(-10px) scale(0.95);
      opacity: 0;
      pointer-events: none;
      visibility: hidden;
      will-change: transform, opacity;
      overflow-x: auto;
      overflow-y: hidden;
      align-content: center;
      scroll-behavior: smooth;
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

    .layer-expand-panel::-webkit-scrollbar {
      height: 7px;
    }

    .layer-expand-panel::-webkit-scrollbar-track {
      background: rgba(148, 163, 184, 0.14);
      border-radius: 999px;
    }

    .layer-expand-panel::-webkit-scrollbar-thumb {
      background: rgba(56, 189, 248, 0.58);
      border-radius: 999px;
    }

    .layer-expand-panel.is-open {
      transform: translateY(-50%) translateX(0) scale(1);
      opacity: 1;
      pointer-events: auto;
      visibility: visible;
    }

    .layer-card {
      width: 56px;
      min-width: 56px;
      height: 56px;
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

    .layer-card-stack {
      position: relative;
      width: 56px;
      min-width: 56px;
      height: 56px;
      flex: 0 0 56px;
      overflow: visible;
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
      height: 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 9px;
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

    .layer-env-radial {
      position: fixed;
      top: var(--radial-top, 100px);
      left: var(--radial-left, 100px);
      width: 270px;
      height: 230px;
      transform: translateX(-50%) translateY(-4px) scale(0.96);
      opacity: 0;
      pointer-events: none;
      transition: transform 0.2s ease, opacity 0.2s ease;
      will-change: transform, opacity;
      z-index: 9999;
      visibility: hidden;
    }

    .layer-env-radial.is-open {
      transform: translateX(-50%) translateY(0) scale(1);
      opacity: 1;
      pointer-events: auto;
      visibility: visible;
    }

    .layer-env-radial__item {
      position: absolute;
      left: 50%;
      bottom: 0;
      width: 64px;
      height: 64px;
      border-radius: 18px;
      border: 1px solid rgba(255,255,255,0.16);
      background: rgba(15, 23, 42, 0.72);
      color: #e2e8f0;
      font-size: 9px;
      font-weight: 800;
      letter-spacing: 0.06em;
      cursor: pointer;
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      box-shadow: 0 8px 18px rgba(0, 0, 0, 0.28);
      transform: translate(var(--tx), var(--ty)) scale(0.7);
      opacity: 0;
      transition: transform 180ms ease-out, opacity 180ms ease-out, box-shadow 180ms ease-out, border-color 180ms ease-out;
      will-change: transform, opacity;
      outline: none;
      pointer-events: auto;
    }

    .layer-env-radial__item.open {
      opacity: 1;
      transform: translate(var(--tx), var(--ty)) scale(1);
    }

    .layer-env-radial__glyph {
      width: 24px;
      height: 24px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #f8fafc;
      filter: drop-shadow(0 2px 10px rgba(0,0,0,0.24));
    }

    .layer-env-radial__glyph svg {
      width: 100%;
      height: 100%;
      display: block;
    }

    .layer-env-radial__text {
      line-height: 1;
      font-size: 8px;
      text-transform: uppercase;
      font-weight: 900;
    }

    .layer-env-radial__item:hover,
    .layer-env-radial__item:focus-visible {
      border-color: rgba(125, 211, 252, 0.7);
      box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.3), 0 10px 22px rgba(3, 21, 43, 0.38);
    }

    .layer-env-radial__item.wind { background: linear-gradient(135deg, rgba(125,211,252,0.96), rgba(14,165,233,0.96)); }
    .layer-env-radial__item.co2 { background: linear-gradient(135deg, rgba(56,189,248,0.96), rgba(37,99,235,0.96)); }
    .layer-env-radial__item.o2 { background: linear-gradient(135deg, rgba(34,211,238,0.96), rgba(14,165,233,0.96)); }

    .layer-env-radial__item.open:nth-child(1) { transition-delay: 0ms; }
    .layer-env-radial__item.open:nth-child(2) { transition-delay: 20ms; }
    .layer-env-radial__item.open:nth-child(3) { transition-delay: 40ms; }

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
  reality: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <defs>
        <linearGradient id="rsky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#7eb6e8"/>
          <stop offset="0.55" stop-color="#c5dcea"/>
          <stop offset="1" stop-color="#e8eef4"/>
        </linearGradient>
      </defs>
      <rect width="160" height="90" fill="url(#rsky)"/>
      <g fill="#94a3b8" opacity="0.55">
        <rect x="18" y="42" width="14" height="38"/>
        <rect x="36" y="30" width="18" height="50"/>
        <rect x="58" y="48" width="12" height="32"/>
        <rect x="78" y="24" width="22" height="56"/>
        <rect x="106" y="40" width="16" height="40"/>
        <rect x="128" y="34" width="14" height="46"/>
      </g>
      <g stroke="#64748b" stroke-width="1.5" opacity="0.4">
        <path d="M0 72 H160"/><path d="M0 78 H160"/>
      </g>
    </svg>
  `),
  night: svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
      <rect width="160" height="90" fill="#050a18"/>
      <g fill="#1e293b">
        <rect x="20" y="40" width="12" height="40"/>
        <rect x="40" y="28" width="16" height="52"/>
        <rect x="70" y="22" width="20" height="58"/>
        <rect x="100" y="36" width="14" height="44"/>
        <rect x="124" y="30" width="18" height="50"/>
      </g>
      <g fill="#fbbf24" opacity="0.85">
        <rect x="43" y="34" width="3" height="3"/><rect x="52" y="42" width="3" height="3"/>
        <rect x="76" y="30" width="3" height="3"/><rect x="84" y="48" width="3" height="3"/>
        <rect x="104" y="44" width="3" height="3"/><rect x="130" y="38" width="3" height="3"/>
      </g>
      <circle cx="128" cy="18" r="8" fill="#e2e8f0" opacity="0.35"/>
      <circle cx="48" cy="58" r="4" fill="#22c55e" opacity="0.9"/>
      <circle cx="96" cy="50" r="5" fill="#ef4444" opacity="0.9"/>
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

const LayerCard = memo(function LayerCard({ id, label, active, previewSrc, onSelect, disabled = false, buttonRef = null }) {
  return (
    <button
      ref={buttonRef}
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
  const visualPreset = useMapStore((s) => s.visualPreset) || 'reality';
  const aqiMode = useMapStore((s) => s.aqiMode);
  const environmentMetric = useMapStore((s) => s.environmentMetric);
  const environmentLayer = useEnvironmentLayerStore();
  const {
    activateEnvironmentLayer,
    openEnvironmentRadial,
    closeEnvironmentRadial,
    toggleEnvironmentRadial,
    setEnvironmentHovered,
  } = useEnvironmentLayerActions();
  const environmentMenuTimerRef = useRef(null);
  const environmentMenuItemRefs = useRef(ENV_RADIAL_ITEMS.map(() => ({ current: null })));
  const environmentButtonRef = useRef(null);
  const environmentRadialRef = useRef(null);
  const layerControlRef = useRef(null);
  const [radialPosition, setRadialPosition] = useState({ top: 100, left: 100 });

  ensureLayerControlStyles();

  const derivedActive = useMemo(() => {
    if (visualPreset === 'night' || mapStyle === 'night') return 'night';
    if (mapStyle === 'terrain' || visualPreset === 'terrain') return 'terrain';
    if (mapStyle === 'satellite' || visualPreset === 'satellite') return 'satellite';
    if (visualPreset === 'environment' || layers.airQuality) return 'airQuality';
    if (layers.co2Emissions) return 'co2';
    if (layers.windAdvection) return 'wind';
    if (layers.drainage) return 'drainage';
    if (layers.traffic) return 'traffic';
    if (layers.hospitals || layers.policeStations || layers.fireStations || layers.schools) return 'facilities';
    if (layers.nasaEvents) return 'nasa';
    if (visualPreset === 'reality' && mapStyle === 'default') return 'reality';
    return null;
  }, [mapStyle, layers, visualPreset]);

  // Requested state management shape — locally track selection for snappy UI,
  // but keep it in sync with the canonical store props.
  const [activeLayer, setActiveLayer] = useState(derivedActive);
  useEffect(() => {
    setActiveLayer(derivedActive);
  }, [derivedActive]);

  const items = useMemo(() => ([
    { id: 'reality', label: 'Reality', previewSrc: PREVIEWS.reality },
    { id: 'satellite', label: 'Satellite', previewSrc: PREVIEWS.satellite },
    { id: 'terrain', label: 'Terrain', previewSrc: PREVIEWS.terrain },
    { id: 'night', label: 'Night', previewSrc: PREVIEWS.night },
    { id: 'airQuality', label: 'Environment', previewSrc: PREVIEWS.airQuality },
    { id: 'drainage', label: 'Drainage', previewSrc: PREVIEWS.drainage },
    { id: 'traffic', label: 'Traffic', previewSrc: PREVIEWS.traffic },
    { id: 'transit', label: 'Transit', previewSrc: PREVIEWS.transit, disabled: true },
    { id: 'facilities', label: 'Facilities', previewSrc: PREVIEWS.facilities },
    { id: 'nasa', label: 'NASA Events', previewSrc: PREVIEWS.nasa },
  ]), []);

  // AQI mode: click-to-pin only (ignore hover collapse) so NASA toggles stay usable.
  const finalOpen = (isTouch || aqiMode) ? isPinnedOpen : isOpen;

  const applyLayer = useCallback((id) => {
    const now = performance.now();
    if (now - lastClickRef.current < CLICK_DEBOUNCE_MS) return;
    lastClickRef.current = now;

    if (id === 'reality') {
      applyVisualPreset('reality');
      return;
    }
    if (id === 'night') {
      // Toggle night atmosphere without destroying basemap
      if (visualPreset === 'night') {
        applyVisualPreset(mapStyle === 'satellite' ? 'satellite' : mapStyle === 'terrain' ? 'terrain' : 'reality');
      } else {
        applyVisualPreset('night');
      }
      return;
    }
    if (id === 'terrain') {
      if (mapStyle === 'terrain') applyVisualPreset('reality');
      else applyVisualPreset('terrain');
      return;
    }
    if (id === 'satellite') {
      if (mapStyle === 'satellite' || visualPreset === 'satellite') applyVisualPreset('reality');
      else applyVisualPreset('satellite');
      return;
    }
    if (id === 'traffic') {
      setLayers((prev) => ({ ...prev, traffic: !prev.traffic }));
      return;
    }
    if (id === 'airQuality') {
      const next = !layers.airQuality;
      setLayers((prev) => ({ ...prev, airQuality: next, aqi: next }));
      if (next) applyVisualPreset('environment');
      else if (visualPreset === 'environment') applyVisualPreset('reality');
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
  }, [layers.airQuality, layers.fireStations, layers.hospitals, layers.policeStations, layers.schools, mapStyle, setLayers, visualPreset]);

  const handleSelect = useCallback((id) => {
    setActiveLayer(id);
    applyLayer(id);
  }, [applyLayer]);

  const isItemActive = useCallback((id) => {
    if (id === 'reality') return visualPreset === 'reality' && mapStyle === 'default';
    if (id === 'night') return visualPreset === 'night' || mapStyle === 'night';
    if (id === 'terrain') return mapStyle === 'terrain' || visualPreset === 'terrain';
    if (id === 'satellite') return mapStyle === 'satellite' || visualPreset === 'satellite';
    if (id === 'airQuality') {
      return visualPreset === 'environment' || !!layers.airQuality || !!layers.co2Emissions || !!layers.windAdvection || !!environmentLayer?.activeSubLayer;
    }
    if (id === 'co2') return !!layers.co2Emissions;
    if (id === 'wind') return !!layers.windAdvection;
    if (id === 'traffic') return !!layers.traffic;
    if (id === 'drainage') return !!layers.drainage;
    if (id === 'facilities') return !!(layers.hospitals || layers.policeStations || layers.fireStations || layers.schools);
    if (id === 'nasa') return !!layers.nasaEvents;
    return activeLayer === id;
  }, [activeLayer, environmentLayer?.activeSubLayer, layers.airQuality, layers.co2Emissions, layers.windAdvection, layers.drainage, layers.fireStations, layers.hospitals, layers.nasaEvents, layers.policeStations, layers.schools, layers.traffic, mapStyle, visualPreset]);

  const clearEnvironmentMenuTimer = useCallback(() => {
    if (environmentMenuTimerRef.current) {
      window.clearTimeout(environmentMenuTimerRef.current);
      environmentMenuTimerRef.current = null;
    }
  }, []);

  const updateRadialAnchor = useCallback(() => {
    const node = environmentButtonRef.current;
    if (!node || typeof window === 'undefined') return;
    const rect = node.getBoundingClientRect();
    const rawTop = rect.top - RADIAL_MENU_HEIGHT - 32;
    const rawLeft = rect.left + rect.width / 2;
    const clamped = clampRadialPosition(rawTop, rawLeft);

    setRadialPosition((prev) => {
      if (prev.top === clamped.top && prev.left === clamped.left) return prev;
      return clamped;
    });
  }, []);

  const openEnvironmentMenu = useCallback(() => {
    if (isTouch) return;
    clearEnvironmentMenuTimer();
    environmentMenuTimerRef.current = window.setTimeout(() => {
      updateRadialAnchor();
      openEnvironmentRadial();
      setEnvironmentHovered(true);
      environmentMenuTimerRef.current = null;
    }, 150);
  }, [clearEnvironmentMenuTimer, isTouch, openEnvironmentRadial, setEnvironmentHovered, updateRadialAnchor]);

  const isMovingIntoEnvironmentRadial = useCallback((event) => {
    const relatedTarget = event?.relatedTarget;
    const radialNode = environmentRadialRef.current;
    return Boolean(radialNode && relatedTarget && radialNode.contains(relatedTarget));
  }, []);

  const closeEnvironmentMenu = useCallback((event) => {
    if (isTouch) return;
    if (isMovingIntoEnvironmentRadial(event)) return;
    clearEnvironmentMenuTimer();
    environmentMenuTimerRef.current = window.setTimeout(() => {
      closeEnvironmentRadial();
      environmentMenuTimerRef.current = null;
    }, 250);
  }, [clearEnvironmentMenuTimer, closeEnvironmentRadial, isMovingIntoEnvironmentRadial, isTouch]);

  const handleEnvironmentMetricSelect = useCallback((metricKey) => {
    activateEnvironmentLayer(metricKey);
  }, [activateEnvironmentLayer]);

  const handleEnvironmentCardClick = useCallback(() => {
    if (isTouch) {
      clearEnvironmentMenuTimer();
      toggleEnvironmentRadial();
      setEnvironmentHovered(true);
      return;
    }
    handleSelect('airQuality');
  }, [clearEnvironmentMenuTimer, handleSelect, isTouch, setEnvironmentHovered, toggleEnvironmentRadial]);

  const handleEnvironmentItemKeyDown = useCallback((event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeEnvironmentRadial();
      return;
    }

    const currentIndex = ENV_RADIAL_ITEMS.findIndex((item, idx) => environmentMenuItemRefs.current[idx]?.current === event.currentTarget);
    if (currentIndex < 0) return;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = environmentMenuItemRefs.current[(currentIndex + 1) % ENV_RADIAL_ITEMS.length]?.current;
      if (next && typeof next.focus === 'function') next.focus();
      return;
    }

    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = environmentMenuItemRefs.current[(currentIndex - 1 + ENV_RADIAL_ITEMS.length) % ENV_RADIAL_ITEMS.length]?.current;
      if (prev && typeof prev.focus === 'function') prev.focus();
    }
  }, [closeEnvironmentRadial]);

  const environmentRadial = environmentLayer?.isRadialOpen && typeof document !== 'undefined'
    ? createPortal(
      <div
        ref={environmentRadialRef}
        className={`layer-env-radial${environmentLayer?.isRadialOpen ? ' is-open' : ''}`}
        style={{
          '--radial-top': `${radialPosition.top}px`,
          '--radial-left': `${radialPosition.left}px`,
        }}
        role="menu"
        aria-label="Environment layers"
        onMouseEnter={() => {
          clearEnvironmentMenuTimer();
          openEnvironmentRadial();
          setEnvironmentHovered(true);
        }}
        onMouseLeave={closeEnvironmentMenu}
      >
        {ENV_RADIAL_ITEMS.map((metric, index) => {
          const active =
            (metric.key === 'wind' && environmentLayer?.activeSubLayer === 'wind') ||
            (metric.key === 'co2' && environmentLayer?.activeSubLayer === 'co2') ||
            (metric.key === 'o2' && environmentLayer?.activeSubLayer === 'o2') ||
            (metric.key === 'o2' && Boolean(layers.airQuality) && String(environmentMetric || 'aqi') === 'o2');
          const offset = radialOffset(metric.angle, 100);
          return (
            <button
              key={metric.key}
              ref={environmentMenuItemRefs.current[index]}
              type="button"
              role="menuitem"
              className={`layer-env-radial__item ${metric.key}${environmentLayer?.isRadialOpen ? ' open' : ''}${active ? ' active' : ''}`}
              aria-label={metric.label}
              aria-pressed={active}
              onMouseEnter={() => {
                clearEnvironmentMenuTimer();
                openEnvironmentRadial();
                setEnvironmentHovered(true);
              }}
              onClick={() => handleEnvironmentMetricSelect(metric.key)}
              onKeyDown={handleEnvironmentItemKeyDown}
              style={{
                '--tx': `${offset.x}px`,
                '--ty': `${offset.y}px`,
              }}
            >
                        <span className="layer-env-radial__glyph" aria-hidden="true">
                          {renderEnvironmentGlyph(metric.key)}
                        </span>
                        <span className="layer-env-radial__text">{metric.label}</span>
            </button>
          );
        })}
      </div>,
      document.body,
    )
    : null;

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
    if (isTouch || aqiMode) return;
    clearCollapseTimer();
    setIsOpen(true);
  }, [aqiMode, clearCollapseTimer, isTouch]);

  const closePanel = useCallback(() => {
    if (isTouch || aqiMode) return;
    clearCollapseTimer();
    collapseTimerRef.current = window.setTimeout(() => {
      setIsOpen(false);
    }, 180);
  }, [aqiMode, clearCollapseTimer, isTouch]);

  const handleIconHover = useCallback(() => {
    openPanel();
  }, [openPanel]);

  const handleIconLeave = useCallback(() => {
    closePanel();
  }, [closePanel]);

  const handleLayerControlEnter = useCallback(() => {
    openPanel();
  }, [openPanel]);

  const handleLayerControlLeave = useCallback((event) => {
    if (isMovingIntoEnvironmentRadial(event)) return;
    closePanel();
    closeEnvironmentMenu(event);
  }, [closeEnvironmentMenu, closePanel, isMovingIntoEnvironmentRadial]);

  const handlePanelEnter = useCallback(() => {
    openPanel();
  }, [openPanel]);

  const handlePanelLeave = useCallback((event) => {
    if (isMovingIntoEnvironmentRadial(event)) return;
    closePanel();
    closeEnvironmentMenu();
  }, [closeEnvironmentMenu, closePanel, isMovingIntoEnvironmentRadial]);

  const handleTriggerClick = useCallback(() => {
    clearCollapseTimer();
    if (aqiMode || isTouch) {
      setIsPinnedOpen((prev) => {
        const next = !prev;
        if (!next) setIsOpen(false);
        else setIsOpen(true);
        return next;
      });
      return;
    }
    setIsPinnedOpen((prev) => {
      const next = !prev;
      if (!next) setIsOpen(false);
      return next;
    });
    setIsOpen(true);
  }, [aqiMode, clearCollapseTimer, isTouch]);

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
    // Outside-click closes pinned tray on touch only.
    // AQI desktop uses explicit Layers click so NASA toggles are not cancelled mid-pointerdown.
    if (!isPinnedOpen || !isTouch) return;
    const handleOutsidePointer = (event) => {
      const root = layerControlRef.current;
      if (!root) return;
      if (root.contains(event.target)) return;
      setIsPinnedOpen(false);
      setIsOpen(false);
      closeEnvironmentRadial();
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    return () => document.removeEventListener('pointerdown', handleOutsidePointer);
  }, [closeEnvironmentRadial, isPinnedOpen, isTouch]);

  useEffect(() => () => clearCollapseTimer(), [clearCollapseTimer]);

  useEffect(() => {
    if (aqiMode) {
      // Open Layers once in AQI mode so NASA Stubble Burning is discoverable for demos.
      setIsPinnedOpen(true);
      setIsOpen(true);
    } else {
      setIsPinnedOpen(false);
      setIsOpen(false);
    }
  }, [aqiMode]);

  useEffect(() => {
    if (!finalOpen) {
      clearEnvironmentMenuTimer();
      closeEnvironmentRadial();
    }
  }, [clearEnvironmentMenuTimer, closeEnvironmentRadial, finalOpen]);

  useEffect(() => () => clearEnvironmentMenuTimer(), [clearEnvironmentMenuTimer]);

  useEffect(() => {
    if (!environmentLayer?.isRadialOpen) return;
    updateRadialAnchor();
    const onWindowChange = () => updateRadialAnchor();
    window.addEventListener('resize', onWindowChange);
    window.addEventListener('scroll', onWindowChange, true);
    return () => {
      window.removeEventListener('resize', onWindowChange);
      window.removeEventListener('scroll', onWindowChange, true);
    };
  }, [environmentLayer?.isRadialOpen, updateRadialAnchor]);

  return (
    <>
      <div
        ref={layerControlRef}
        className="layer-hover-control"
        aria-label="Map layers"
        onMouseEnter={handleLayerControlEnter}
        onMouseLeave={handleLayerControlLeave}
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
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 3L3 7.5L12 12L21 7.5L12 3Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
              <path d="M3 12L12 16.5L21 12" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
              <path d="M3 16.5L12 21L21 16.5" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
            </svg>
            <span className="layer-tooltip">Layers</span>
          </button>

          <div
            className={`layer-expand-panel${finalOpen ? ' is-open' : ''}${aqiMode ? ' is-aqi-mode' : ''}`}
            onMouseEnter={handlePanelEnter}
            onMouseLeave={handlePanelLeave}
          >
            {aqiMode ? (
              <AqiLayersPanel />
            ) : (
              items.map((item) => {
                if (item.id !== 'airQuality') {
                  return (
                    <LayerCard
                      key={item.id}
                      id={item.id}
                      label={item.label}
                      previewSrc={item.previewSrc}
                      active={isItemActive(item.id)}
                      disabled={!!item.disabled}
                      onSelect={handleSelect}
                    />
                  );
                }

                return (
                  <div
                    key={item.id}
                    className="layer-card-stack"
                    onMouseEnter={openEnvironmentMenu}
                    onMouseLeave={closeEnvironmentMenu}
                  >
                    <LayerCard
                      id={item.id}
                      label={item.label}
                      previewSrc={item.previewSrc}
                      active={isItemActive(item.id)}
                      disabled={!!item.disabled}
                      buttonRef={environmentButtonRef}
                      onSelect={handleEnvironmentCardClick}
                    />
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
      {environmentRadial}
    </>
  );
});

export default LayerSwitcher;
