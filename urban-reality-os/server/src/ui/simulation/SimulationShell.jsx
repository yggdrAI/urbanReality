import SimulationClock from '../../simulation/SimulationClock.js';
import { useEffect, useRef, useState } from 'react';
import useMapStore from '../../store/useMapStore.js';
import SimulationInteraction from '../../simulation/SimulationInteractionController.js';
import WorldState from '../../simulation/WorldState.js';
import CommandBus from '../../simulation/CommandBus.js';
import { bootstrapSimulationCore } from '../../simulation/index.js';
import { useSimulationKeyboard } from '../../simulation/useSimulationKeyboard.js';
import { useSimMapSelection } from '../../simulation/useSimMapSelection.js';
import { useSimulationInteraction } from '../../simulation/useSimulationInteraction.js';
import PlacementPreview from '../build/PlacementPreview.jsx';
import { SIM_MODES } from './modeTypes.js';
import CommandBar from './CommandBar.jsx';
import BuildDock from './BuildDock.jsx';
import PlacementHUD from './PlacementHUD.jsx';
import EntityInspector from './EntityInspector.jsx';
import SimulationTimeline from './SimulationTimeline.jsx';
import EventFeed from './EventFeed.jsx';
import LayerControl from './LayerControl.jsx';
import AICommandBar from './AICommandBar.jsx';
import AIProposalCard from './AIProposalCard.jsx';
import AIInsightPanel from './AIInsightPanel.jsx';
import ScenarioPanel from './ScenarioPanel.jsx';
import SelectionHighlight from './SelectionHighlight.jsx';
import IntelligenceWorkspace from './intel/IntelligenceWorkspace.jsx';
import IntelMapOverlay from './intel/IntelMapOverlay.jsx';
import DevInteractionOverlay from '../../components/DevInteractionOverlay.jsx';
import UrbanAI from '../../simulation/ai/UrbanAI.js';
import ProposalTransaction from '../../simulation/ai/ProposalTransaction.js';
import ScenarioRegistry from '../../simulation/scenarios/ScenarioRegistry.js';
import './tokens.css';
import './simulation-shell.css';

/**
 * Phase 5 command center — presentation shell over Phase 2–4 spine.
 */
export default function SimulationShell({
  cityEngine,
  engines,
  initError,
  appMode,
}) {
  const buildEngine = engines?.buildEngine;
  const mapReady = useMapStore((s) => s.mapReady);
  const setAqiMode = useMapStore((s) => s.setAqiMode);
  const [mode, setMode] = useState(SIM_MODES.BUILD);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [intelRequest, setIntelRequest] = useState(null);

  const {
    isPlacing,
    tool: placeTool,
    enterPlacing,
    cancel,
    confirmPlacement,
    mode: interactionMode,
  } = useSimulationInteraction();

  useEffect(() => {
    // Expose Phase 6 APIs first — must not depend on engine bootstrap succeeding
    if (typeof window !== 'undefined') {
      const prev = window.__UR_SIMULATION__ || {};
      window.__UR_SIMULATION__ = {
        ...prev,
        WorldState: prev.WorldState || WorldState,
        CommandBus: prev.CommandBus || CommandBus,
        SimulationInteraction: prev.SimulationInteraction || SimulationInteraction,
        UrbanAI,
        ProposalTransaction,
        ScenarioRegistry,
        undo: prev.undo || ((ctx) => CommandBus.undo(ctx)),
        redo: prev.redo || ((ctx) => CommandBus.redo(ctx)),
        dispatch: prev.dispatch || ((cmd, ctx) => CommandBus.dispatch(cmd, ctx)),
      };
      window.UR_SIMULATION = window.__UR_SIMULATION__;
    }

    try {
      if (buildEngine) {
        bootstrapSimulationCore({
          buildEngine,
          cityEngine: engines?.citySimulationEngine || cityEngine,
        });
        SimulationInteraction.setDeps({
          buildEngine,
          cityEngine: engines?.citySimulationEngine || cityEngine,
        });
      }
      UrbanAI.setDeps({
        buildEngine,
        cityEngine: engines?.citySimulationEngine || cityEngine,
        trafficEngine: engines?.trafficEngine,
      });
      ScenarioRegistry.ensureBaseline();
    } catch (err) {
      console.warn('[SimulationShell] bootstrap soft-fail', err);
    }
  }, [buildEngine, cityEngine, engines?.citySimulationEngine, engines?.trafficEngine]);

  // Leaving simulation from the global top bar unmounts this shell: pause the
  // clock with the real engine and drop any in-progress placement.
  // Runs on unmount only (not when an engine reference changes mid-session).
  const engineRef = useRef(null);
  useEffect(() => { engineRef.current = cityEngine || engines?.citySimulationEngine || null; }, [cityEngine, engines?.citySimulationEngine]);
  useEffect(() => () => {
    try { SimulationClock.pause({ cityEngine: engineRef.current }); } catch { /* already paused */ }
    try { SimulationInteraction.cancel(); } catch { /* nothing to cancel */ }
  }, []);

  useSimulationKeyboard({
    buildEngine,
    enabled: appMode === 'simulation' && Boolean(buildEngine),
  });
  useSimMapSelection({
    enabled: appMode === 'simulation',
    mapReady,
  });

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        const tag = e.target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        document.getElementById('sim-ai-command-input')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleMode = (next) => {
    setMode(next);
    if (next === SIM_MODES.ANALYZE) {
      setLayersOpen(true);
    }
    if (next === SIM_MODES.SIMULATE) {
      setEventsOpen(true);
      if (isPlacing) cancel();
    }
    if (next === SIM_MODES.PREDICT) {
      setAqiMode(true, {keepSimulation:true});
      useMapStore.getState().setAqiMapHorizon(24);
      useMapStore.getState().setWorkspace('forecast');
    } else if (mode === SIM_MODES.PREDICT) {
      setAqiMode(false);
    }
    if (next === SIM_MODES.INTEL && isPlacing) cancel();
  };

  const handleSelectAsset = async (type) => {
    handleMode(SIM_MODES.BUILD);
    await enterPlacing(type);
  };

  const handleApply = async () => {
    await confirmPlacement({ buildEngine });
  };

  const handleCancelConfirm = async () => {
    if (placeTool) await enterPlacing(placeTool);
    else await cancel();
  };

  const handleAIPreview = async (proposal) => {
    const place = proposal?.actions?.find((a) => a.commandType === 'PlaceAsset');
    if (!place?.payload?.type) return;
    handleMode(SIM_MODES.BUILD);
    await enterPlacing(place.payload.type);
    const loc = place.payload.location;
    if (loc && buildEngine) {
      const preview = {
        type: place.payload.type,
        location: loc,
        position: loc,
        isValid: true,
        valid: true,
        rotation: 0,
      };
      if (typeof buildEngine.previewPlacement === 'function') {
        buildEngine.previewPlacement({ type: place.payload.type, location: loc, map: null });
      } else {
        buildEngine.preview = preview;
        buildEngine.selectedBuilding = place.payload.type;
      }
      SimulationInteraction.setEphemeralPreview?.(preview);
    }
  };

  const handleOpenIntel = (tab, overlay) => {
    handleMode(SIM_MODES.INTEL);
    setIntelRequest({ tab, overlay, at: Date.now() });
  };

  if (appMode !== 'simulation') return null;

  const showBuildDock = mode === SIM_MODES.BUILD && interactionMode !== 'SIMULATING';
  const showTimeline = mode === SIM_MODES.SIMULATE || mode === SIM_MODES.BUILD;
  const showScenarios = mode === SIM_MODES.SCENARIOS;
  const showIntel = mode === SIM_MODES.INTEL;

  return (
    <div className="sim-shell" aria-label="Simulation command center">
      <button className="sim-btn ur-exit" onClick={()=>{
        SimulationClock.pause({cityEngine:cityEngine || engines?.citySimulationEngine});
        cancel();
        setAqiMode(false);
        useMapStore.getState().setAppMode('explore');
      }}>Exit simulation</button>
      <CommandBar mode={mode} onModeChange={handleMode} />

      <details className="sim-shell__ai"><summary>Ask Urban AI</summary>
        <AICommandBar />
        <AIInsightPanel />
      </details>

      <AIProposalCard buildEngine={buildEngine} onPreview={handleAIPreview} onOpenIntel={handleOpenIntel} />

      <BuildDock
        visible={showBuildDock}
        selectedType={placeTool}
        onSelect={handleSelectAsset}
        onCancel={() => cancel()}
      />

      <PlacementHUD
        onApply={handleApply}
        onCancelConfirm={handleCancelConfirm}
      />

      <EntityInspector />

      <LayerControl
        visible={layersOpen && mode === SIM_MODES.ANALYZE}
        onClose={() => setLayersOpen(false)}
      />

      <EventFeed
        visible={eventsOpen && mode === SIM_MODES.SIMULATE}
        onClose={() => setEventsOpen(false)}
      />

      <ScenarioPanel visible={showScenarios} onClose={() => setMode(SIM_MODES.BUILD)} />

      {showIntel && <IntelligenceWorkspace request={intelRequest} onClose={() => handleMode(SIM_MODES.BUILD)} />}
      <IntelMapOverlay active={showIntel} />

      {showTimeline && (
        <div className="sim-shell__timeline">
          <SimulationTimeline cityEngine={cityEngine || engines?.citySimulationEngine} />
        </div>
      )}

      {initError && (
        <div className="sim-shell__error" role="alert">
          Urban Intelligence init: {initError.message || String(initError)}
        </div>
      )}

      {buildEngine && (
        <PlacementPreview
          buildEngine={buildEngine}
          isPlacing={isPlacing}
          selectedBuilding={placeTool}
        />
      )}

      <SelectionHighlight />
      {import.meta.env.DEV && new URLSearchParams(location.search).has('debugSimulation') && <DevInteractionOverlay />}
    </div>
  );
}
