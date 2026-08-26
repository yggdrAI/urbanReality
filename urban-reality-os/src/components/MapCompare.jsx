import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { STYLE_URLS } from '../constants/mapConstants';

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export default function MapCompare({
  leftStyle = 'default',
  rightStyle = 'satellite',
  height = 500,
  options = {},
}) {
  const containerRef = useRef(null);
  const leftRef = useRef(null);
  const rightRef = useRef(null);
  const sliderRef = useRef(null);
  const leftMapRef = useRef(null);
  const rightMapRef = useRef(null);
  const syncingRef = useRef(false);
  const draggingRef = useRef(false);
  const [position, setPosition] = useState(50);

  const compareOptions = useMemo(() => ({
    orientation: options.orientation === 'horizontal' ? 'horizontal' : 'vertical',
    mousemove: !!options.mousemove,
  }), [options.orientation, options.mousemove]);

  useEffect(() => {
    if (!leftRef.current || !rightRef.current) return undefined;

    const leftStyleUrl = STYLE_URLS[leftStyle] || STYLE_URLS.ultraLight || STYLE_URLS.default;
    const rightStyleUrl = STYLE_URLS[rightStyle] || STYLE_URLS.ultraLight || STYLE_URLS.default;

    const commonOpts = {
      center: [77.209, 28.6139],
      zoom: 12,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
    };

    const leftMap = new maplibregl.Map({
      container: leftRef.current,
      style: leftStyleUrl,
      ...commonOpts,
    });

    const rightMap = new maplibregl.Map({
      container: rightRef.current,
      style: rightStyleUrl,
      ...commonOpts,
    });

    leftMapRef.current = leftMap;
    rightMapRef.current = rightMap;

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

    return () => {
      leftMap.off('move', handleLeftMove);
      rightMap.off('move', handleRightMove);
      try { leftMap.remove(); } catch {}
      try { rightMap.remove(); } catch {}
      leftMapRef.current = null;
      rightMapRef.current = null;
    };
  }, [leftStyle, rightStyle]);

  useEffect(() => {
    const updateClip = () => {
      const container = containerRef.current;
      if (!container) return;
      const left = leftRef.current;
      const right = rightRef.current;
      const slider = sliderRef.current;
      if (!left || !right || !slider) return;

      const rect = container.getBoundingClientRect();
      const isHorizontal = compareOptions.orientation === 'horizontal';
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
  }, [position, compareOptions.orientation]);

  useEffect(() => {
    const onMove = (clientX, clientY) => {
      const container = containerRef.current;
      if (!container || !draggingRef.current) return;
      const rect = container.getBoundingClientRect();
      const isHorizontal = compareOptions.orientation === 'horizontal';
      const next = isHorizontal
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
  }, [compareOptions.orientation]);

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%', height, overflow: 'hidden' }}>
      <div
        ref={leftRef}
        style={{ position: 'absolute', inset: 0 }}
        onMouseDown={() => { draggingRef.current = true; }}
        onTouchStart={() => { draggingRef.current = true; }}
      />
      <div
        ref={rightRef}
        style={{ position: 'absolute', inset: 0 }}
        onMouseDown={() => { draggingRef.current = true; }}
        onTouchStart={() => { draggingRef.current = true; }}
      />
      <div
        ref={sliderRef}
        aria-label="Compare slider"
        role="separator"
        style={{
          position: 'absolute',
          zIndex: 5,
          background: 'rgba(255,255,255,0.92)',
          boxShadow: '0 0 0 1px rgba(15,23,42,0.18), 0 0 18px rgba(15,23,42,0.16)',
          transform: compareOptions.orientation === 'horizontal' ? 'translateY(-1px)' : 'translateX(-1px)',
          pointerEvents: 'auto',
        }}
        onMouseDown={() => { draggingRef.current = true; }}
        onTouchStart={() => { draggingRef.current = true; }}
      />
      <div style={{ position: 'absolute', left: 12, top: 12, zIndex: 6, padding: '8px 10px', borderRadius: 999, background: 'rgba(15,23,42,0.72)', color: '#fff', fontSize: 12 }}>
        Swipe compare demo
      </div>
    </div>
  );
}
