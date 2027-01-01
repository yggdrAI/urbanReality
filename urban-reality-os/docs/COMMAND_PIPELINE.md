# Command Pipeline (Phase 3)

## Authoritative flow

```
UI (PlacementPreview / CityGameHUD)
        ↓
   CommandBus.dispatch(command)
        ↓
   command.validate()
        ↓
   command.execute()
        ↓
   WorldState mutation
        ↓
   WorldState.pushEvent + EventBus adapter (legacy)
        ↓
   MapLibre plugins / KPI / city engines
```

**Rule:** UI must not call `BuildingManager.confirmPlacement` / `undo` / `removePlacement` for simulation commits. Use CommandBus.

Preview (`previewPlacement`) is ephemeral and must not upsert WorldState assets.

---

## Commands registered

| Type | Status |
|------|--------|
| `PlaceAsset` | Implemented (via BuildingManager adapter) |
| `RemoveAsset` | Implemented |
| `MoveAsset` | Stub — `NOT_IMPLEMENTED` (Phase 5) |
| `RotateAsset` | Stub — `NOT_IMPLEMENTED` (Phase 5) |
| `SetInteractionMode` | Implemented |
| `SetSimulationTime` | Implemented |
| `StartSimulation` | Implemented |
| `PauseSimulation` | Implemented |
| `ResetSimulation` | Implemented |

## Result contract

```js
{
  success: true | false,
  commandId: string,
  affectedEntities: string[],
  events: string[],
  errors: [{ code, message }],
  warnings: [{ code, message }],
  validation: { valid, errors, warnings, metrics },
  result: any,
  ok: boolean // back-compat alias of success
}
```

---

## Simulation clock

`WorldState.simulation.clock` is authoritative.

`SimulationClock` adapts:

| Legacy | Role after Phase 3 |
|--------|---------------------|
| `CitySimulationEngine` gameDay/gameTime | Synced FROM clock on start/set/reset |
| `TimeSlider` sky time | Presentation lighting only |
| `mapSlice.year` + `SimulationEngine` | Year-projection adapter (unchanged) |
| `aqiMapHorizon` | AQI domain (unchanged) |

City simulation **does not auto-start** on map ready. Play/Pause in `CityGameHUD` dispatches `StartSimulation` / `PauseSimulation`.

---

## Legacy adapters

```
PlaceAssetCommand
  → BuildingManager.confirmPlacement (__urCommandContext=true)
  → EventBus build:confirmed (legacy consumers: BuildLayerPlugin, city sync)
  → WorldState.upsertAsset (authoritative)

WorldState.bridgeEventBus()
  → still mirrors build:* / city:tick for backward compatibility
```

DevGuard warns in DEV when `confirmPlacement` runs without command context.

---

## Debug

```js
window.__UR_SIMULATION__ = {
  WorldState, CommandBus, KPIRegistry, SimulationClock,
  lastCommand, lastCommandResult, lastEvent,
  interactionMode, simulationTime,
  dispatch, undo, redo,
}
```

---

## Remaining direct mutation paths (Phase 4+)

- Zone brush still calls `CitySimulationEngine.paintZone` from PlacementPreview
- `BuildingManager.placeBuildingAt` (auto-develop from construction) bypasses CommandBus
- Legacy `BuilderUI.jsx` may still call confirmPlacement if mounted
- Year `SimulationEngine.setYear` from TimeSlider (separate domain)
