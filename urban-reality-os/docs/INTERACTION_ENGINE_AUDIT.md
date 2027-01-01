# Interaction Engine Audit (Phase 4)

**Date:** 2026-09-18  
**Prerequisite:** Phase 3 CommandBus complete  
**Code paths under:** `urban-reality-os/server/src`

---

## 1. Current interaction states

### React / Zustand (UI source of truth today)

| Location | Fields | Role |
|----------|--------|------|
| `state/useBuildStore.js` | `isPlacing`, `selectedBuilding`, `step`, `preview`, `rotation` | Placement UI SOT |
| `PlacementPreview.jsx` refs | `isPlacingRef`, `roadStateRef`, zone drag refs | Gesture SM |
| `BuildingManager` | `selectedBuilding`, `preview`, `rotation` | Engine preview |
| `InteractionEngine` | `_interactionMode` default/build/measure/select | **Unrelated** legacy |

### WorldState (`simulation.interaction`)

Fields: `mode`, `selectedEntityId`, `hoveredEntityId`, `tool`, `placementPreview`, `lastValidation`

Modes: `IDLE | SELECTING | PLACING | POSITIONING | ROTATING | CONFIRMING | SIMULATING | INSPECTING | SCENARIO_COMPARE`

**Writers today:** PlacementPreview ↔ SetInteractionMode; PlaceAsset CONFIRMING→IDLE; EventBus bridge on `build:selected` / `build:confirmed`.

**Gap:** UI still owns `isPlacing` independently. `selectedEntityId` unused. No sim-asset inspector.

---

## 2. Map event handlers

| Handler | File | Behavior |
|---------|------|----------|
| Window capture mouse/key | `PlacementPreview.jsx` | Placement when `isPlacing` |
| MapLibre click | `useInteractions.js` | City-toggle location analysis |
| MapLibre click | `TwinBuildingInspector.jsx` | OSM 3D building + AQI |
| HUD speed | `CityGameHUD.jsx` | Start/Pause commands |

Handlers can fight: placement uses window capture; location/AQI clicks still fire underneath.

---

## 3. Placement flow

```
BuildPanel.select → useBuildStore.isPlacing=true + BuildingManager.setSelectedBuilding
→ PlacementPreview listeners
→ previewPlacement (ephemeral)
→ commitPlacement → PlaceAssetCommand → WorldState + map
→ BuildPanel clears isPlacing on build:confirmed
```

---

## 4. Selection / inspection

**Absent** for BuildingManager placements. TwinBuildingInspector is OSM/AQI only. RemoveAsset registered but no UI.

---

## 5. Zone painting

`paintZoneAt` → `CitySimulationEngine.paintZone/eraseZone` → mutates `ZoningEngine._zones` + EventBus.

**Authoritative simulation mutation outside CommandBus.** Must become `PaintZoneCommand` / `EraseZoneCommand`.

---

## 6. `placeBuildingAt`

Sole caller: `CitySimulationEngine` on `construction:completed` (auto-develop). Bypasses CommandBus; WorldState still mirrors via `build:confirmed`. Wrap as PlaceAsset with `source: 'autoDevelop'`.

---

## 7. BuilderUI

**Unmounted dead code** (`BuilderUI.jsx`). Live UI is `UrbanIntelligenceUI` → `BuildPanel`. Document as legacy; do not rewrite.

---

## 8. Keyboard

| Key | PlacementPreview | Conflict |
|-----|------------------|----------|
| Esc | cancel preview | OK |
| R | rotate / road axis | `useKeyboardShortcuts` may reset camera |
| Ctrl+Z/Y | CommandBus undo/redo | BuildPanel buttons still call BM undo directly |
| Shift | zone erase | — |

---

## 9. Camera

No placement flyTo. Intentional: keep camera stable on place.

---

## 10. Remaining legacy paths

1. Zone brush direct mutation  
2. `placeBuildingAt` auto-develop  
3. BuildPanel Undo/Redo → BuildingManager (parallel to CommandBus)  
4. Dual `isPlacing` vs WorldState.mode  
5. Dead BuilderUI  
6. No selection/inspector for sim assets  

---

## 11. Phase 4 insertion plan

```
server/src/simulation/
  SimulationInteractionController.js
  useSimulationInteraction.js
  commands/PaintZoneCommand.js
  components/SimAssetInspector.jsx  (minimal, not full redesign)
  DevInteractionOverlay.jsx         (DEV only)
```

1. Derive `isPlacing` from WorldState  
2. Controller owns mode enter/leave, Esc, Delete, selection  
3. Gate `useInteractions` when mode is PLACING/CONFIRMING  
4. Zone → commands  
5. Auto-develop → PlaceAsset with metadata  
6. Inspector + highlight selected placement  

---

## Scorecard (pre-Phase-4)

| Concern | Status |
|---------|--------|
| PlaceAsset via CommandBus | Done (P3) |
| Authoritative interaction mode in UI | **Missing** |
| Entity select/inspect/delete | **Missing** |
| Zone via CommandBus | **Missing** |
| Esc consistency | Partial |
| Sim mode gates placement | Partial (`appMode`) |
| BuilderUI | Dead |

---

## 12. Phase 4 completion (2026-09-18)

### Landed

| Item | Status |
|------|--------|
| `SimulationInteractionController` + `useSimulationInteraction` | Done |
| `isPlacing` derived from WorldState modes | Done (BuildStore is presentation mirror only) |
| PlacementPreview → confirm via controller / CommandBus | Done |
| PaintZone / EraseZone commands | Done |
| `placeBuildingAt` auto-develop → PlaceAsset `autoDevelop` | Done |
| SimAssetInspector + DevInteractionOverlay | Done |
| Keyboard ESC / R / Delete / Ctrl+Z/Y / Space | Done (`useSimulationKeyboard`) |
| Map click selection (`useSimMapSelection`) | Done |
| `useInteractions` gated while placing | Done |
| SIMULATING ↔ BUILD transition on place | Done |
| Unit tests `interaction.test.js` + `worldState.test.js` | **27/27 pass** |

### Browser E2E (actual)

- Simulation mode enters; CityGameHUD (Day/Treasury/Play) mounts
- City Builder catalog visible (Residential Zone etc.)
- MapLibre canvas remains intact across AQI chrome
- No page errors after fixing `useSyncExternalStore` unstable snapshot (max update depth)
- Automation could not read `window.__UR_SIMULATION__` (property not visible to patchright evaluate) — command-path assertions covered by unit tests; UI shell verified in browser

### Remaining limitations (Phase 5+)

- Map selection highlight styling (visual only)
- Zone brush undo granularity (per stroke vs per cell)
- Window debug handles unreliable under headless automation
- Major visual redesign deferred to Phase 5
- Move/Rotate asset commands still stubs
