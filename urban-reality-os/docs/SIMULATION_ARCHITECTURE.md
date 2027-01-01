# Urban Reality OS — Simulation Architecture

**Target:** Enterprise digital twin + AI urban planning platform  
**Principle:** One authoritative WorldState; commands mutate; map/UI/AI project  

Companion docs: `SIMULATION_ENGINE_AUDIT.md`, `SIMULATION_ROADMAP.md`

---

## 1. Core pipeline

```
USER ACTION / AI PROPOSAL
        ↓
   typed COMMAND
        ↓
   VALIDATION (spatial + domain)
        ↓
   STATE TRANSITION (transaction)
        ↓
   WorldState (authoritative)
        ↓
   ┌────────────┬────────────┬────────────┐
   ▼            ▼            ▼            ▼
 MapAdapter   KPIRegistry  EventLog   AI Context
 (MapLibre)   (read-only)  (audit)    (propose only)
```

**AI never commits WorldState.** AI emits proposals → user confirms → CommandBus executes.

---

## 2. WorldState (schemaVersion `"2.0"`)

Conceptual model (implemented incrementally):

```js
WorldState {
  schemaVersion: "2.0",
  scenarioId,
  simulation: {
    clock: { time, year, day, hour, minute, speed, paused },
    interaction: { mode, selectedEntityId, tool, hoveredEntityId, placementPreview },
  },
  population, economy, mobility, infrastructure,
  environment: { aqiHorizon, weather, flood, heat },
  zoning, assets[], roads[], utilities,
  hazards, incidents, policies,
  scenarios: { baselineId, activeId, list[] },
  metrics: {},      // KPI cache — filled by KPIRegistry
  events: [],       // ring buffer of sim events
  budget,
}
```

**Rules:**

- UI displays values only from WorldState or explicit adapters (e.g. live AQI API).  
- Missing model → label `"Model unavailable"` — never invent.  
- Asset IDs are stable (`asset_*` / existing `build-*`), never array indexes.

---

## 3. Command system (Phase 3 — implemented)

See `docs/COMMAND_PIPELINE.md` for the live flow.

```
UI → CommandBus.dispatch → validate → execute → WorldState → EventBus adapter → map/KPI
```

Preview is ephemeral. Only PlaceAsset (and related) commits assets.

---

## 4. Interaction state machine

Single enum — **no scattered booleans**:

```
IDLE → SELECTING → PLACING → POSITIONING → ROTATING → CONFIRMING
IDLE → INSPECTING
IDLE → SIMULATING
IDLE → SCENARIO_COMPARE
```

Stored under `WorldState.simulation.interaction`.

Map adapters read this to:

- show placement preview  
- dim irrelevant layers  
- enable/disable pointer handlers  

---

## 5. Spatial validation

`SpatialValidationEngine.validate(assetType, location, world)` →

```js
ValidationResult {
  valid: boolean,
  errors: [{ code, message }],
  warnings: [{ code, message }],
  metrics: { … },
}
```

Checks (phased): zoning, road access, slope, flood, utilities, conflicts.  
Reuse `PlacementEngine.validatePlacement` as first implementation; expand without throwing away grid logic.

---

## 6. Adapters (preserve existing systems)

| Adapter | Responsibility |
|---------|----------------|
| `MapAdapter` | MapEngine + LayerEngine only |
| `BuildAdapter` | BuildingManager / BuildLayerPlugin |
| `CitySimAdapter` | CitySimulationEngine tick → WorldState |
| `AqiAdapter` | Read-only horizon + surface into `environment` |
| `PersistAdapter` | export/import scenario JSON + localStorage |

**Do not rewrite** MapLibre, AQI FastAPI, or Gemini grounding.

---

## 7. KPIRegistry

```js
KPIRegistry.get("population") → { value, unit, source, available }
```

Sources: WorldState fields or registered providers.  
UI must not invent counters.

---

## 8. Scenario engine

```js
Scenario {
  scenarioId, name, description,
  baseSnapshot, modifications[],
  createdAt, author, status, metrics
}
```

Operations: create, duplicate, rename, run, compare, delete, restore.  
Comparison produces BEFORE / AFTER / DELTA from two WorldState snapshots.

---

## 9. AI decision-support

```
UrbanAIEngine
  → intent parse (NL → structured proposal)
  → consult ML providers (AQI, flood, traffic, …)
  → generate Recommendation { evidence, constraints, confidence, requiresApproval }
  → user Preview / Apply / Cancel
  → Apply = CommandBus.dispatch
```

Providers:

- `APIModelProvider` (Gemini / FastAPI)  
- `RuleBasedFallback` (deterministic, labeled)  

Fake chatbot numbers are forbidden.

---

## 10. UI information architecture

**Map ~80% viewport.** Contextual panels only.

| Mode | Left / tools | Right | Bottom |
|------|--------------|-------|--------|
| BUILD | Asset library | Validation + cost | — |
| SIMULATE | Layers | Run controls | Timeline |
| ANALYZE | Layers | KPI + impact | Charts |
| PREDICT | Forecast layers | AI insights | Horizon |
| SCENARIOS | Scenario list | Compare | Diff timeline |

Top: brand · scenario · clock · KPIs · AI command · session.  
Ctrl+K command palette (power user).

---

## 11. Insertion strategy (non-destructive)

```
server/src/simulation/          ← NEW authoritative core
server/src/core/EventBus.js     ← keep; bridge events ↔ commands
server/src/core/building/*      ← wrap, don't delete
server/src/engines/MapEngine.js ← untouched internals
server/src/adapters/aqi*        ← untouched contracts
```

Zustand becomes a **read projection** of WorldState (gradual migration).

---

## 12. Persistence

```js
exportScenario() → { schemaVersion: "2.0", world, meta }
importScenario(json) → migrate → WorldState
```

Migrations: `1.x` (localStorage placements) → `2.0`.

---

## 13. Observability & debug

Dev-only Simulation Inspector:

- WorldState snapshot  
- Last command / event  
- Interaction mode  
- Clock  
- Active scenario  
- Adapter latency  

Structured logs around command execute/fail.
