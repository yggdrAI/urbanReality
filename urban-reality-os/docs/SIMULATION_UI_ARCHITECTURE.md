# Simulation UI Architecture — Phase 5

**Date:** 2026-09-18  
**Principle:** Map first. WorldState / CommandBus / SimulationInteractionController unchanged.

## Visual hierarchy

1. **MapLibre map** — 75–85% of viewport (primary surface)
2. **Command bar** — scenario, clock, KPIs (top)
3. **Mode switcher** — BUILD · SIMULATE · ANALYZE · PREDICT · SCENARIOS
4. **Tool rail** — compact left icons
5. **Contextual panels** — Build dock, placement HUD, inspector, layers (only when relevant)
6. **Timeline** — bottom center, SimulationClock only
7. **Debug overlay** — DEV only

## Operating modes

| Mode | Surfaces |
|------|----------|
| BUILD | Asset dock, placement HUD, validation, confirm |
| SIMULATE | Timeline emphasis, speeds, event feed; build dock collapsed |
| ANALYZE | Layer control (existing map layers) |
| PREDICT | Existing prediction / AQI forecast entry points |
| SCENARIOS | Scenario list from WorldState.scenarioId (no fake scenarios) |

## Z-index

`MAP < MAP_CONTROLS < TOOL_RAIL < COMMAND_BAR < CONTEXT < INSPECTOR < MODAL < TOAST < DEBUG`

Tokens: `--sim-z-*` in `ui/simulation/tokens.css`.

## State ownership (unchanged)

```
React presentation  ←  SimulationInteractionController  ←  WorldState
                              ↓
                         CommandBus
```

React must not invent KPIs, clock, or placement commits.

## Components

`SimulationShell` → CommandBar, ModeSwitcher, KPIBar, AICommandBar, ToolRail, BuildDock, PlacementHUD, EntityInspector, SimulationTimeline, EventFeed, LayerControl, FloatingPanel.

## Responsive

Dock and inspector collapse to bottom sheet under ~900px width; map remains full-bleed behind chrome.

## React subscription rule

`WorldState.getSnapshot()` deep-clones. Never pass it to `useSyncExternalStore`.
Use `WorldState.getRevision()` / `useWorldRevision()` (primitive `updatedAt`) instead.

## Browser verification (2026-09-18)

- SimulationShell mounts in simulation mode
- Modes BUILD / SIMULATE / ANALYZE / PREDICT / SCENARIOS visible
- Compact Build dock (zones / build / infra / civic / amenities)
- Timeline + KPI bar from WorldState / KPIRegistry (unavailable when model missing)
- CityOperatingSystem “command layer” hidden in simulation
- MapLibre canvas intact; no max-update-depth crash after revision fix
- Unit tests: 27/27 simulation tests pass
