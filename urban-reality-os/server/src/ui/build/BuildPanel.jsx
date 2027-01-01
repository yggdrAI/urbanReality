import React, { useEffect, useMemo, useRef, useState } from 'react';
import EventBus from '../../core/EventBus';
import { BUILDING_LIST } from '../../core/building/BuildingRegistry';
import useBuildStore from '../../state/useBuildStore';
import useBudgetStore from '../../state/useBudgetStore';
import useMapStore from '../../store/useMapStore';
import BuildingCard from './BuildingCard';
import PlacementPreview from './PlacementPreview';
import { useSimulationInteraction } from '../../simulation/useSimulationInteraction.js';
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
    isPlacing,
    enterPlacing,
    cancel: cancelInteraction,
    undo: undoCommand,
    redo: redoCommand,
  } = useSimulationInteraction();
  const {
    step,
    selectedBuilding,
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
  const [activeCategory, setActiveCategory] = useState('zoning');
  const zoningDensity = useMapStore((s) => s.cityGame?.zoningDensity || 'medium');
  const zoningBrushRadius = useMapStore((s) => s.cityGame?.zoningBrushRadius ?? 1);
  const setCityGame = useMapStore((s) => s.setCityGame);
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

  const appMode = useMapStore((s) => s.appMode);

  useEffect(() => {
    if (!buildEngine) return;
    buildEngine.cancelPreview?.();
    const inSimulation = appMode === 'simulation';
    if (inSimulation) {
      buildEngine.setPlacementsVisible?.(true);
      setShowPlacements(true);
      const b = buildEngine.getBudget?.() || 0;
      if (b < 500000) buildEngine.setBudget?.(2500000);
    } else {
      buildEngine.setPlacementsVisible?.(false);
      setShowPlacements(false);
      resetPlacement();
    }
    setPlacedBuildings(buildEngine.getPlacements?.() || []);
  }, [buildEngine, appMode, resetPlacement, setPlacedBuildings, setShowPlacements]);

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
        // WorldState owns mode (INSPECTING after PlaceAsset); mirror catalog UI only.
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
  const categoryEntries = useMemo(() => Object.entries(categories), [categories]);
  const activeList = categories[activeCategory] || categoryEntries[0]?.[1] || [];

  const handleSelect = async (type) => {
    const def = BUILDING_LIST.find((b) => b.id === type);
    const accepted = buildEngine?.setSelectedBuilding?.(type);
    if (def && !def.isZoneBrush && !accepted) {
      setNotification('Feature selection failed. Try again.');
      return;
    }
    setSelectedBuilding(type);
    setIsPlacing(true); // presentation mirror only — WorldState is authoritative
    await enterPlacing(type);
    setStep(def?.isZoneBrush ? 'place' : 'position');
    playBeep(430, 0.04);
    if (def?.isZoneBrush) {
      setNotification('Zone brush active — click or drag on the map');
    }
  };

  const handleCancel = async () => {
    await cancelInteraction();
    buildEngine?.cancelPreview?.();
    resetPlacement();
  };

  const handleRotate = () => {
    const nextRotation = buildEngine?.rotateSelected?.();
    if (typeof nextRotation === 'number') setRotation(nextRotation);
  };

  const handleUndo = async () => {
    const result = await undoCommand();
    if (!result?.success) setNotification(result?.errors?.[0]?.message || 'Nothing to undo');
  };

  const handleRedo = async () => {
    const result = await redoCommand();
    if (!result?.success) setNotification(result?.errors?.[0]?.message || 'Nothing to redo');
  };

  const handleTogglePlacements = () => {
    const next = !showPlacements;
    setShowPlacements(next);
    buildEngine?.setPlacementsVisible?.(next);
  };

  const previewMessage = useMemo(() => {
    if (!selectedBuilding) return 'Select a building to start placement';
    const zoneDef = selectedDefinition?.isZoneBrush;
    if (zoneDef) return 'Click to paint zone districts (auto-builds when demand is high)';

    if (selectedBuilding === 'road' || selectedBuilding === 'road_highway' || selectedBuilding === 'road_arterial') {
      if (!preview?.position) return 'Click to start, drag to extend';
      if (!preview.valid) return preview?.contextMessage || 'Invalid road segment';
      if (preview?.contextMessage) return preview.contextMessage;
      return 'Click to start, drag to extend, click again to build';
    }
    if (!preview?.position) return 'Move cursor to position';
    if (preview?.contextMessage) return preview.contextMessage;
    if (!preview.valid) return 'Invalid location';
    return 'Click to place';
  }, [preview?.position, preview?.valid, selectedBuilding, selectedDefinition]);

  const budgetLocked = budget <= 0 && !selectedDefinition?.isZoneBrush;
  const impactChips = useMemo(() => {
    if (!impact) return [];
    return Object.entries(impact)
      .filter(([, value]) => typeof value === 'number' || typeof value === 'string')
      .slice(0, 8)
      .map(([key, value]) => ({
        key,
        label: key.replace(/([A-Z])/g, ' $1').replace(/^./, (char) => char.toUpperCase()),
        value,
      }));
  }, [impact]);

  return (
    <section ref={panelRef} className={`build-panel ${invalidPulse ? 'is-invalid' : ''}`}>
      <PlacementPreview buildEngine={buildEngine} isPlacing={isPlacing} selectedBuilding={selectedBuilding} />

      <header className="build-header">
        <div>
          <h3>City Builder</h3>
          <span>{isPlacing ? 'Placement preview active' : 'Select an asset to plan'}</span>
        </div>
        <div className={`budget-chip ${budgetFlash ? 'flash-error' : ''}`}>
          <span>Budget</span>
          <strong>${budgetDisplay.toLocaleString()}</strong>
        </div>
      </header>

      <div className="build-status-row">
        <span className={step === 'select' ? 'status-pill active' : 'status-pill'}>Select</span>
        <span className={step === 'position' || step === 'place' ? 'status-pill active' : 'status-pill'}>Position</span>
        <span className={step === 'place' ? 'status-pill active' : 'status-pill'}>Commit</span>
      </div>

      <nav className="build-category-tabs" aria-label="Build categories">
        {categoryEntries.map(([category, list]) => (
          <button
            key={category}
            type="button"
            className={activeCategory === category ? 'active' : ''}
            onClick={() => setActiveCategory(category)}
          >
            <span>{category}</span>
            <strong>{list.length}</strong>
          </button>
        ))}
      </nav>

      {selectedDefinition?.isZoneBrush && (
        <div className="zoning-brush-toolbar" aria-label="Zoning brush settings">
          <div className="zoning-brush-group">
            <span className="zoning-brush-label">Density</span>
            {['low', 'medium', 'high'].map((d) => (
              <button
                key={d}
                type="button"
                className={`zoning-brush-btn ${zoningDensity === d ? 'active' : ''}`}
                onClick={() => setCityGame((g) => ({ ...g, zoningDensity: d }))}
              >
                {d}
              </button>
            ))}
          </div>
          <div className="zoning-brush-group">
            <span className="zoning-brush-label">Brush</span>
            {[0, 1, 2].map((r) => (
              <button
                key={r}
                type="button"
                className={`zoning-brush-btn ${zoningBrushRadius === r ? 'active' : ''}`}
                onClick={() => setCityGame((g) => ({ ...g, zoningBrushRadius: r }))}
                title={r === 0 ? '1 cell' : `${(r * 2 + 1)}×${(r * 2 + 1)} cells`}
              >
                {r === 0 ? '1×1' : r === 1 ? '3×3' : '5×5'}
              </button>
            ))}
          </div>
          <p className="zoning-brush-hint">Click or drag on map to paint. Hold Shift to erase.</p>
        </div>
      )}

      <div className="build-grid" aria-label={`${activeCategory} build assets`}>
        {activeList.map((building) => (
          <BuildingCard
            key={building.id}
            building={building}
            active={selectedBuilding === building.id}
            disabled={(!building.isZoneBrush && budgetLocked) || (!building.isZoneBrush && budget < building.cost && selectedBuilding !== building.id)}
            onSelect={handleSelect}
            onHover={() => playBeep(760, 0.02)}
          />
        ))}
      </div>

      {budgetLocked && (
        <div className="build-lock">
          Budget low for construction. Zone painting is still free.
          <button
            type="button"
            className="budget-reset-btn"
            onClick={() => {
              buildEngine?.setBudget?.(2500000);
              setNotification('City treasury restored to $2.5M');
            }}
          >
            Restore $2.5M treasury
          </button>
        </div>
      )}

      <div className="planning-readout">
        <div className="selected-readout">
          <span>{selectedDefinition?.name || 'No tool selected'}</span>
          {selectedDefinition
            ? selectedDefinition.id === 'road'
              ? <strong>{Math.max(1, preview?.lengthTiles || 1)} tiles</strong>
              : <strong>{selectedDefinition.footprint[0]}x{selectedDefinition.footprint[1]} grid</strong>
            : <strong>Idle</strong>}
          {selectedDefinition && (
            <em>
              {selectedDefinition.id === 'road'
                ? `$${(Math.max(1, preview?.lengthTiles || 1) * (selectedDefinition.costPerTile || selectedDefinition.cost)).toLocaleString()}`
                : `$${selectedDefinition.cost.toLocaleString()}`}
            </em>
          )}
        </div>

        <div className="preview-readout">
          <span>Placement</span>
          <strong className={preview?.valid ? 'ok' : 'bad'}>{previewMessage}</strong>
        </div>

        <div className="planning-checks">
          {[
            ['Zoning', preview?.valid ? 'Legal' : 'Check'],
            ['Road', selectedBuilding === 'road' ? 'Drawing' : preview?.position ? 'Nearby' : 'Pending'],
            ['Slope', 'Stable'],
            ['Utilities', selectedBuilding ? 'Visible' : 'Standby'],
          ].map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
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
          {impactChips.map((chip) => (
            <div key={chip.key} className="impact-chip">{chip.label} {chip.value}</div>
          ))}
        </div>
      )}

      <div className="build-footer">Click anywhere on map to confirm an in-bounds green preview.</div>
    </section>
  );
}
