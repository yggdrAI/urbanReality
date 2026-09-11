import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import 'maplibre-gl/dist/maplibre-gl.css';
import { STYLE_URLS, MAP_CONFIG } from '../../constants/mapConstants';
import { buildDeckLayers } from '../../engines/analytics/AnalyticsLayerRegistry';

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function createCompareOverlay(dataset = {}, visibility = {}) {
  const overlay = new MapboxOverlay({
    interleaved: true,
    layers: buildDeckLayers(dataset, visibility),
  });
  return {
    overlay,
    setDataset(nextDataset) {
      overlay.setProps({ layers: buildDeckLayers(nextDataset, visibility) });
    },
    destroy(map) {
      try { map.removeControl(overlay); } catch {}
    },
  };
}

function MetricBadge({ label, value, accent = '#60a5fa' }) {
  return (
    <div style={{
      padding: '8px 12px',
      borderRadius: 10,
      background: 'rgba(15,23,42,0.78)',
      border: `1px solid ${accent}33`,
      color: '#f8fafc',
      minWidth: 120,
    }}
    >
      <div style={{ fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: '#94a3b8' }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: accent }}>{value}</div>
    </div>
  );
}

export default function ScenarioMapCompare({
  baseline,
  intervention,
  height = 500,
  orientation = 'vertical',
}) {
  const containerRef = useRef(null);
  const leftRef = useRef(null);
  const rightRef = useRef(null);
  const sliderRef = useRef(null);
  const leftOverlayRef = useRef(null);
  const rightOverlayRef = useRef(null);
  const syncingRef = useRef(false);
  const draggingRef = useRef(false);
  const [position, setPosition] = useState(50);

  const baselineMetrics = baseline?.metrics || {};
  const interventionMetrics = intervention?.metrics || {};
  const improvement = useMemo(() => {
    const base = Number(baselineMetrics.floodedKm2) || 0;
    const next = Number(interventionMetrics.floodedKm2) || 0;
    if (!base) return 0;
    return Math.round(((base - next) / base) * 100);
  }, [baselineMetrics.floodedKm2, interventionMetrics.floodedKm2]);

  useEffect(() => {
    if (!leftRef.current || !rightRef.current) return undefined;

    const commonOpts = {
      center: MAP_CONFIG.center,
      zoom: MAP_CONFIG.zoom,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
    };

    const leftMap = new maplibregl.Map({
      container: leftRef.current,
      style: STYLE_URLS.default,
      ...commonOpts,
    });
    const rightMap = new maplibregl.Map({
      container: rightRef.current,
      style: STYLE_URLS.default,
      ...commonOpts,
    });

    const syncMaps = (source, target) => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      target.jumpTo({
        center: source.getCenter(),
        zoom: source.getZoom(),
        bearing: source.getBearing(),
        pitch: source.getPitch(),
      });
      syncingRef.current = false;
    };

    const handleLeftMove = () => syncMaps(leftMap, rightMap);
    const handleRightMove = () => syncMaps(rightMap, leftMap);
    leftMap.on('move', handleLeftMove);
    rightMap.on('move', handleRightMove);

    leftMap.on('load', () => {
      leftOverlayRef.current = createCompareOverlay(baseline?.layers, { simulationOutput: true, floodZones: true });
      leftMap.addControl(leftOverlayRef.current.overlay);
    });

    rightMap.on('load', () => {
      rightOverlayRef.current = createCompareOverlay(intervention?.layers, { simulationOutput: true, floodZones: true });
      rightMap.addControl(rightOverlayRef.current.overlay);
    });

    return () => {
      leftMap.off('move', handleLeftMove);
      rightMap.off('move', handleRightMove);
      leftOverlayRef.current?.destroy(leftMap);
      rightOverlayRef.current?.destroy(rightMap);
      try { leftMap.remove(); } catch {}
      try { rightMap.remove(); } catch {}
    };
  }, [baseline, intervention]);

  useEffect(() => {
    const updateClip = () => {
      const container = containerRef.current;
      const left = leftRef.current;
      const right = rightRef.current;
      const slider = sliderRef.current;
      if (!container || !left || !right || !slider) return;

      const rect = container.getBoundingClientRect();
      const isHorizontal = orientation === 'horizontal';
      const pos = clamp(position, 0, 100);

      if (isHorizontal) {
        const y = (rect.height * pos) / 100;
        left.style.clipPath = `inset(0 0 ${Math.max(0, rect.height - y)}px 0)`;
        right.style.clipPath = `inset(${y}px 0 0 0)`;
        slider.style.left = '0';
        slider.style.top = `${y}px`;
        slider.style.width = '100%';
        slider.style.height = '2px';
        slider.style.cursor = 'ns-resize';
      } else {
        const x = (rect.width * pos) / 100;
        left.style.clipPath = `inset(0 ${Math.max(0, rect.width - x)}px 0 0)`;
        right.style.clipPath = `inset(0 0 0 ${x}px)`;
        slider.style.top = '0';
        slider.style.left = `${x}px`;
        slider.style.height = '100%';
        slider.style.width = '2px';
        slider.style.cursor = 'ew-resize';
      }
    };

    updateClip();
    window.addEventListener('resize', updateClip);
    return () => window.removeEventListener('resize', updateClip);
  }, [position, orientation]);

  useEffect(() => {
    const onMove = (clientX, clientY) => {
      const container = containerRef.current;
      if (!container || !draggingRef.current) return;
      const rect = container.getBoundingClientRect();
      const next = orientation === 'horizontal'
        ? ((clientY - rect.top) / rect.height) * 100
        : ((clientX - rect.left) / rect.width) * 100;
      setPosition(clamp(next, 0, 100));
    };

    const onMouseMove = (event) => onMove(event.clientX, event.clientY);
    const onMouseUp = () => { draggingRef.current = false; };
    const onTouchMove = (event) => {
      const touch = event.touches[0];
      if (touch) onMove(touch.clientX, touch.clientY);
    };
    const onTouchEnd = () => { draggingRef.current = false; };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [orientation]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, height: '100%' }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <MetricBadge label={baseline?.label || 'BASELINE'} value={`${baselineMetrics.floodedKm2 ?? '—'} km² flooded`} accent="#f87171" />
        <MetricBadge label={intervention?.label || 'INTERVENTION'} value={`${interventionMetrics.floodedKm2 ?? '—'} km² flooded`} accent="#34d399" />
        <MetricBadge label="Improvement" value={improvement ? `${improvement}% reduction` : '—'} accent="#a78bfa" />
      </div>

      <div ref={containerRef} style={{ position: 'relative', width: '100%', flex: 1, minHeight: height, overflow: 'hidden', borderRadius: 16 }}>
        <div ref={leftRef} style={{ position: 'absolute', inset: 0 }} />
        <div ref={rightRef} style={{ position: 'absolute', inset: 0 }} />
        <div
          ref={sliderRef}
          aria-label="Scenario compare slider"
          role="separator"
          style={{
            position: 'absolute',
            zIndex: 5,
            background: 'rgba(255,255,255,0.92)',
            boxShadow: '0 0 0 1px rgba(15,23,42,0.18), 0 0 18px rgba(15,23,42,0.16)',
          }}
          onMouseDown={() => { draggingRef.current = true; }}
          onTouchStart={() => { draggingRef.current = true; }}
        />
        <div style={{ position: 'absolute', left: 12, top: 12, zIndex: 6, padding: '8px 10px', borderRadius: 999, background: 'rgba(239,68,68,0.82)', color: '#fff', fontSize: 12 }}>
          {baseline?.label || 'BASELINE'}
        </div>
        <div style={{ position: 'absolute', right: 12, top: 12, zIndex: 6, padding: '8px 10px', borderRadius: 999, background: 'rgba(16,185,129,0.82)', color: '#fff', fontSize: 12 }}>
          {intervention?.label || 'INTERVENTION'}
        </div>
      </div>
    </div>
  );
}
