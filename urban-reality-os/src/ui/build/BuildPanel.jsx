import React, { useEffect, useMemo, useRef, useState } from 'react';
import EventBus from '../../core/EventBus';
import { BUILDING_LIST } from '../../core/building/BuildingRegistry';
import useBuildStore from '../../state/useBuildStore';
import useBudgetStore from '../../state/useBudgetStore';
import useMapStore from '../../store/useMapStore';
import BuildingCard from './BuildingCard';
import PlacementPreview from './PlacementPreview';
import './build-panel.css';

function previewSyncKey(preview) {
  if (!preview) return 'none';
  const loc = preview.location || {};
  return [
    preview.type || '',
    preview.id || '',
    preview.valid ?? preview.isValid ?? '',
    Number(loc.lng || 0).toFixed(6),
    Number(loc.lat || 0).toFixed(6),
    Number(preview.rotation || 0).toFixed(3),
  ].join('|');
}

function useBudgetTween(target) {
  const [value, setValue] = useState(target);

  useEffect(() => {
    const start = value;
    const delta = target - start;
    const duration = 320;
    const t0 = performance.now();
    let raf = 0;

    const tick = (ts) => {
      const progress = Math.min(1, (ts - t0) / duration);
      const eased = 1 - (1 - progress) * (1 - progress);
      setValue(Math.round(start + delta * eased));
      if (progress < 1) raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  return value;
}

function playBeep(freq = 440, duration = 0.07) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration + 0.02);
  } catch (_) {
    // Ignore audio failures in restricted browsers.
  }
}

export default function BuildPanel({ buildEngine }) {
  const setNotification = useMapStore((s) => s.setNotification);
  const {
    step,
    selectedBuilding,
    isPlacing,
    placedBuildings,
    preview,
    showPlacements,
    setSelectedBuilding,
    setIsPlacing,
    setPlacedBuildings,
    addPlacedBuilding,
    removePlacedBuilding,
    setPreview,
    setRotation,
    setShowPlacements,
    setStep,
    resetPlacement,
  } = useBuildStore();
  const budget = useBudgetStore((s) => s.value);

  const [invalidPulse, setInvalidPulse] = useState(false);
  const [budgetFlash, setBudgetFlash] = useState(false);
  const [impact, setImpact] = useState(null);
  const budgetDisplay = useBudgetTween(budget);
  const panelRef = useRef(null);
  const syncIntervalRef = useRef(0);
  const lastPreviewKeyRef = useRef(previewSyncKey(preview));

  // Lightweight sync keeps build UI aligned with engine state during placement.
  useEffect(() => {
    if (!buildEngine || !isPlacing) return;

    const syncState = () => {
      const currentPreview = buildEngine.preview;
      const currentPlacements = buildEngine.getPlacements?.() || [];

      const nextPreviewKey = previewSyncKey(currentPreview);
      const previewChanged = nextPreviewKey !== lastPreviewKeyRef.current;

      if (previewChanged) {
        lastPreviewKeyRef.current = nextPreviewKey;
        setPreview(currentPreview);
      }

      // Placements diverged: re-sync from engine.
      if (currentPlacements.length !== placedBuildings.length) {
        setPlacedBuildings(currentPlacements);
      }
    };

    syncState();
    syncIntervalRef.current = window.setInterval(syncState, 120);

    return () => {
      if (syncIntervalRef.current) {
        clearInterval(syncIntervalRef.current);
        syncIntervalRef.current = 0;
      }
    };
  }, [buildEngine, isPlacing, placedBuildings.length, setPlacedBuildings, setPreview]);

  useEffect(() => {
    if (!buildEngine) return;
    // Ensure build mode is OFF by default on startup/reload.
    buildEngine.cancelPreview?.();
    buildEngine.setPlacementsVisible?.(false);
    setShowPlacements(false);
    resetPlacement();
    setPlacedBuildings(buildEngine.getPlacements?.() || []);
  }, [buildEngine, resetPlacement, setPlacedBuildings, setShowPlacements]);

  useEffect(() => {
    const unsubscribers = [
      EventBus.on('build:preview', (data) => {
        setPreview(data);

        const previewValid = Boolean(data?.isValid ?? data?.valid);
        const isRoad = (selectedBuilding === 'road') || data?.type === 'road';
        const isFirstRoadClick = isRoad && data?.dragState === 'ready';

        if (isFirstRoadClick) {
          // First road click arms dragging, but user is still positioning.
          setStep('position');
          return;
        }

        if (previewValid) {
          setStep('place');
        } else {
          setStep(selectedBuilding ? 'position' : 'select');
        }
      }),
      EventBus.on('build:preview-cleared', (payload) => {
        if (payload?.source && payload.source !== 'building-manager') return;
        if (!payload?.source && payload?.type === undefined) return;
        setPreview(null);
        setStep('select');
      }),
      EventBus.on('build:preview-cancelled', (payload) => {
        if (payload?.source && payload.source !== 'building-manager') return;
        if (!payload?.source && payload?.type === undefined) return;
        resetPlacement();
      }),
      EventBus.on('build:confirmed', (placement) => {
        addPlacedBuilding(placement);
        setIsPlacing(false);
        setSelectedBuilding(null);
        setPreview(null);
        setStep('select');
        playBeep(620, 0.09);
      }),
      EventBus.on('build:removed', (placement) => {
        removePlacedBuilding(placement.id);
      }),
      EventBus.on('build:hydrated', (payload) => {
        setPlacedBuildings(payload.placements || []);
      }),
      EventBus.on('build:impact-changed', (nextImpact) => {
        setImpact(nextImpact || null);
      }),
      EventBus.on('build:placement-invalid', ({ reason }) => {
        setInvalidPulse(true);
        window.setTimeout(() => setInvalidPulse(false), 320);

        const reasonToMessage = {
          INSUFFICIENT_BUDGET: 'Insufficient budget',
          COLLISION: 'Placement overlaps an existing building',
          TOO_CLOSE_TO_BUILDING: 'Too close to building',
          OUT_OF_BOUNDS: 'Placement is out of bounds',
          INVALID_TERRAIN: 'Placement terrain is invalid',
          INVALID_RAILWAY_CROSSING: 'Invalid: Railway Crossing',
          INVALID_WATER_CROSSING: 'Invalid: Water Crossing',
          INVALID_BUILDING_OVERLAP: 'Invalid: Building Overlap',
          RESTRICTED_ZONE: 'Invalid: Restricted Zone',
        };

        if (reason === 'INSUFFICIENT_BUDGET') {
          setBudgetFlash(true);
          window.setTimeout(() => setBudgetFlash(false), 420);
        }

        setNotification(reasonToMessage[reason] || 'Invalid placement');
        playBeep(170, 0.12);
      }),
      EventBus.on('build:error', (payload) => {
        setNotification(payload?.message || 'Build action failed');
        playBeep(170, 0.12);
      }),
    ];

    return () => {
      unsubscribers.forEach((off) => off?.());
    };
  }, [
    addPlacedBuilding,
    removePlacedBuilding,
    selectedBuilding,
    setNotification,
    setPlacedBuildings,
    setPreview,
    setSelectedBuilding,
    setStep,
    resetPlacement,
  ]);

  const selectedDefinition = useMemo(
    () => BUILDING_LIST.find((item) => item.id === selectedBuilding) || null,
    [selectedBuilding]
  );

  const categories = useMemo(() => {
    const grouped = {};
    BUILDING_LIST.forEach((building) => {
      const key = building.category || 'other';
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(building);
    });
    return grouped;
  }, []);

  const handleSelect = (type) => {
    const accepted = buildEngine?.setSelectedBuilding(type);
    if (!accepted) {
      setNotification('Feature selection failed. Try again.');
      return;
    }
    setSelectedBuilding(type);
    setIsPlacing(true);
    setStep('position');
    playBeep(430, 0.04);
  };

  const handleCancel = () => {
    buildEngine?.cancelPreview();
    resetPlacement();
  };

  const handleRotate = () => {
    const nextRotation = buildEngine?.rotateSelected?.();
    if (typeof nextRotation === 'number') setRotation(nextRotation);
  };

  const handleUndo = () => {
    buildEngine?.undo?.();
  };

  const handleRedo = () => {
    buildEngine?.redo?.();
  };

  const handleTogglePlacements = () => {
    const next = !showPlacements;
    setShowPlacements(next);
    buildEngine?.setPlacementsVisible?.(next);
  };

  const previewMessage = useMemo(() => {
    if (!selectedBuilding) return 'Select a building to start placement';
    if (selectedBuilding === 'road') {
      if (!preview?.position) return 'Click to start, drag to extend';
      if (!preview.valid) return preview?.contextMessage || 'Invalid road segment';
      if (preview?.contextMessage) return preview.contextMessage;
      return 'Click to start, drag to extend, click again to build';
    }
    if (!preview?.position) return 'Move cursor to position';
    if (preview?.contextMessage) return preview.contextMessage;
    if (!preview.valid) return 'Invalid location';
    return 'Click to place';
  }, [preview?.position, preview?.valid, selectedBuilding]);

  const budgetLocked = budget <= 0;

  return (
    <section ref={panelRef} className={`build-panel ${invalidPulse ? 'is-invalid' : ''}`}>
      <PlacementPreview buildEngine={buildEngine} isPlacing={isPlacing} selectedBuilding={selectedBuilding} />

      <header className="build-header">
        <h3>Build Mode</h3>
        <div className={`budget-chip ${budgetFlash ? 'flash-error' : ''}`}>
          <span>Budget</span>
          <strong>${budgetDisplay.toLocaleString()}</strong>
        </div>
      </header>

      <div className="stepper">
        <span className={step === 'select' ? 'step active' : 'step'}>1. Select</span>
        <span className={step === 'position' || step === 'place' ? 'step active' : 'step'}>2. Position</span>
        <span className={step === 'place' ? 'step active' : 'step'}>3. Place</span>
      </div>

      {Object.entries(categories).map(([category, list]) => (
        <div key={category} className="build-category">
          <div className="build-category-title">{category}</div>
          <div className="build-grid">
            {list.map((building) => (
              <BuildingCard
                key={building.id}
                building={building}
                active={selectedBuilding === building.id}
                disabled={budgetLocked || (budget < building.cost && selectedBuilding !== building.id)}
                onSelect={handleSelect}
                onHover={() => playBeep(760, 0.02)}
              />
            ))}
          </div>
        </div>
      ))}

      {budgetLocked && <div className="build-lock">Budget depleted. Undo or wait for funds to continue.</div>}

      {selectedDefinition && (
        <div className="selected-readout">
          <span>{selectedDefinition.name}</span>
          {selectedDefinition.id === 'road'
            ? <span>Length: {Math.max(1, preview?.lengthTiles || 1)} tiles</span>
            : <span>{selectedDefinition.footprint[0]}x{selectedDefinition.footprint[1]} tiles</span>}
          {selectedDefinition.id === 'road'
            ? <span>${(Math.max(1, preview?.lengthTiles || 1) * (selectedDefinition.costPerTile || selectedDefinition.cost)).toLocaleString()}</span>
            : <span>${selectedDefinition.cost.toLocaleString()}</span>}
        </div>
      )}

      <div className="preview-readout">
        <span>{preview?.name ? `Preview: ${preview.name}` : 'Preview status'}</span>
        <span className={preview?.valid ? 'ok' : 'bad'}>
          {previewMessage}
        </span>
      </div>

      <div className="build-actions">
        <button type="button" onClick={handleRotate} disabled={!selectedBuilding}>R Rotate</button>
        <button type="button" onClick={handleCancel}>Esc Cancel</button>
        <button type="button" onClick={handleUndo} disabled={!buildEngine?.canUndo?.()}>Ctrl+Z Undo</button>
        <button type="button" onClick={handleRedo} disabled={!buildEngine?.canRedo?.()}>Redo</button>
      </div>

      <button type="button" className="toggle-placements" onClick={handleTogglePlacements}>
        {showPlacements ? 'Hide Placements' : 'Show Placements'} ({placedBuildings.length})
      </button>

      {showPlacements && (
        <div className="placements-list">
          {placedBuildings.length === 0 && <div className="empty">No placements yet</div>}
          {placedBuildings.slice().reverse().map((item) => (
            <div key={item.id} className="placement-row">
              <span>{item.name}</span>
              <span>{item.location.lng.toFixed(3)}, {item.location.lat.toFixed(3)}</span>
              <span>${item.cost.toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}

      {impact && (
        <div className="impact-strip">
          <div className="impact-chip">Score {impact.score}</div>
          <div className="impact-chip">Mobility {impact.mobility}</div>
          <div className="impact-chip">Flood {impact.floodRisk}</div>
          <div className="impact-chip">Green {impact.greenery}</div>
          <div className="impact-chip">Heat {impact.heat}</div>
        </div>
      )}

      <div className="build-footer">Click anywhere on map to confirm an in-bounds green preview.</div>
    </section>
  );
}
