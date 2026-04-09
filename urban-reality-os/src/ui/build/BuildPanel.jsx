import React, { useEffect, useMemo, useRef, useState } from 'react';
import EventBus from '../../core/EventBus';
import { BUILDING_LIST } from '../../core/building/BuildingRegistry';
import useBuildStore from '../../state/useBuildStore';
import useMapStore from '../../store/useMapStore';
import BuildingCard from './BuildingCard';
import PlacementPreview from './PlacementPreview';
import './build-panel.css';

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
    selectedBuilding,
    isPlacing,
    budget,
    placedBuildings,
    preview,
    showPlacements,
    currentStep,
    setSelectedBuilding,
    setIsPlacing,
    setBudget,
    setPlacedBuildings,
    addPlacedBuilding,
    removePlacedBuilding,
    setPreview,
    setRotation,
    setShowPlacements,
    setCurrentStep,
    resetPlacement,
  } = useBuildStore();

  const [invalidPulse, setInvalidPulse] = useState(false);
  const [budgetFlash, setBudgetFlash] = useState(false);
  const budgetDisplay = useBudgetTween(budget);
  const panelRef = useRef(null);

  useEffect(() => {
    if (!buildEngine) return;
    setBudget(buildEngine.getBudget());
    setPlacedBuildings(buildEngine.getPlacements());
  }, [buildEngine, setBudget, setPlacedBuildings]);

  useEffect(() => {
    const unsubscribers = [
      EventBus.on('build:preview', (data) => {
        setPreview(data);
        setCurrentStep(3);
      }),
      EventBus.on('build:preview-cleared', () => {
        setPreview(null);
        setCurrentStep(selectedBuilding ? 2 : 1);
      }),
      EventBus.on('build:preview-cancelled', () => {
        setIsPlacing(false);
      }),
      EventBus.on('build:confirmed', (placement) => {
        addPlacedBuilding(placement);
        setCurrentStep(2);
        playBeep(620, 0.09);
      }),
      EventBus.on('build:removed', (placement) => {
        removePlacedBuilding(placement.id);
      }),
      EventBus.on('build:hydrated', (payload) => {
        setBudget(payload.budget);
        setPlacedBuildings(payload.placements || []);
      }),
      EventBus.on('build:budget-changed', (nextBudget) => {
        const numericBudget = typeof nextBudget === 'number' ? nextBudget : nextBudget?.budget;
        setBudget(Number.isFinite(numericBudget) ? numericBudget : 0);
      }),
      EventBus.on('build:placement-invalid', ({ reason }) => {
        setInvalidPulse(true);
        window.setTimeout(() => setInvalidPulse(false), 320);

        const reasonToMessage = {
          INSUFFICIENT_BUDGET: 'Insufficient budget',
          COLLISION: 'Placement overlaps an existing building',
          OUT_OF_BOUNDS: 'Placement is out of bounds',
          INVALID_TERRAIN: 'Placement terrain is invalid',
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
    setBudget,
    setCurrentStep,
    setIsPlacing,
    setNotification,
    setPlacedBuildings,
    setPreview,
  ]);

  const selectedDefinition = useMemo(
    () => BUILDING_LIST.find((item) => item.id === selectedBuilding) || null,
    [selectedBuilding]
  );

  const handleSelect = (type) => {
    if (!buildEngine?.setSelectedBuilding(type)) return;
    setSelectedBuilding(type);
    setIsPlacing(true);
    setCurrentStep(2);
    playBeep(430, 0.04);
  };

  const handleCancel = () => {
    buildEngine?.cancelPreview();
    setIsPlacing(false);
    setCurrentStep(selectedBuilding ? 2 : 1);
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
        <span className={currentStep >= 1 ? 'step active' : 'step'}>1. Select</span>
        <span className={currentStep >= 2 ? 'step active' : 'step'}>2. Position</span>
        <span className={currentStep >= 3 ? 'step active' : 'step'}>3. Place</span>
      </div>

      <div className="build-grid">
        {BUILDING_LIST.map((building) => (
          <BuildingCard
            key={building.id}
            building={building}
            active={selectedBuilding === building.id}
            disabled={budget < building.cost && selectedBuilding !== building.id}
            onSelect={handleSelect}
            onHover={() => playBeep(760, 0.02)}
          />
        ))}
      </div>

      {selectedDefinition && (
        <div className="selected-readout">
          <span>{selectedDefinition.name}</span>
          <span>{selectedDefinition.footprint[0]}x{selectedDefinition.footprint[1]} tiles</span>
          <span>${selectedDefinition.cost.toLocaleString()}</span>
        </div>
      )}

      <div className="preview-readout">
        <span>{preview ? `Preview: ${preview.name}` : 'Move cursor over map to preview placement'}</span>
        <span className={preview?.isValid ? 'ok' : 'bad'}>
          {preview ? (preview.isValid ? 'Valid' : preview.reason || 'Invalid') : 'Waiting'}
        </span>
      </div>

      <div className="build-actions">
        <button type="button" onClick={handleRotate}>R Rotate</button>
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

      <div className="build-footer">Click anywhere on map to confirm an in-bounds green preview.</div>
    </section>
  );
}
