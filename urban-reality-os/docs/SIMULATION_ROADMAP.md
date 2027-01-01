# Urban Reality OS — Simulation Rebuild Roadmap

**Mission:** Coherent, reliable, AI-native digital twin simulation engine  
**Constraint:** Preserve MapLibre, AQI, Gemini grounding, Digital Twin paths  

See: `SIMULATION_ENGINE_AUDIT.md`, `SIMULATION_ARCHITECTURE.md`

---

## Phase overview

| Phase | Name | Goal | Status |
|-------|------|------|--------|
| 1 | Architecture audit | Docs + baseline | **Done** (this doc set) |
| 2 | Authoritative WorldState | Schema, store, projectors | **Foundation landed** |
| 3 | Command / Event architecture | CommandBus + undo stack | **Done (Phase 3)** |
| 4 | Map interaction state machine | IDLE…CONFIRMING | Pending |
| 5 | Placement engine upgrade | Command-backed place/move/remove | Pending |
| 6 | Spatial validation | Structured ValidationResult | Pending |
| 7 | Simulation clock | Unified year/day/hour/speed | Pending |
| 8 | Scenario engine | Baseline / what-if / compare | Pending |
| 9 | KPI + events | KPIRegistry + event log | Pending |
| 10 | UI redesign | Build/Simulate/Analyze IA | Pending |
| 11 | AI decision-support | UrbanAIEngine proposals | Pending |
| 12 | NL command interface | Ctrl+K + intent → command | Pending |
| 13 | Performance | Workers, batching, spatial index | Pending |
| 14 | Testing | Unit + integration + E2E | Pending |
| 15 | Polish | A11y, errors, debug inspector | Pending |

---

## Phase 1 — Audit (complete)

**Deliverables:**

- `docs/SIMULATION_ENGINE_AUDIT.md`
- `docs/SIMULATION_ARCHITECTURE.md`
- `docs/SIMULATION_ROADMAP.md`

**Findings (summary):** Working MapLibre + AQI + city builder placement; fragmented clocks/state; dead geospatial mocks; no WorldState/Command pipeline.

---

## Phase 2 — WorldState (current)

**Deliverables:**

- `server/src/simulation/WorldState.js`
- `server/src/simulation/schema.js`
- `server/src/simulation/InteractionState.js`
- `server/src/simulation/CommandBus.js` (skeleton)
- `server/src/simulation/kpi/KPIRegistry.js` (skeleton)
- Bridge from existing `build:*` / `city:tick` EventBus → WorldState
- Unit tests for snapshot / serialize / interaction modes
- **No MapLibre rewrite; no AQI regression**

**Exit criteria:**

- [x] `WorldState.getSnapshot()` returns schemaVersion `2.0`
- [x] Placements mirrored from BuildingManager events (EventBus bridge)
- [x] Interaction mode is a single enum, not scattered booleans
- [ ] Existing sim UI still places buildings *(runtime verify next session)*
- [ ] AQI mode still loads *(runtime verify next session)*
- [x] Unit tests for snapshot / serialize / interaction / PlaceAsset validate

**Phase 2 files:** `server/src/simulation/**`, wired via `useUrbanIntelligence` → `bootstrapSimulationCore`.

---

## Phase 3 — Commands (**complete**)

**Deliverables:**

- PlacementPreview commits via `PlaceAsset` + CommandBus only
- Preview cannot upsert WorldState assets
- Interaction mode via `SetInteractionMode`
- `SimulationClock` authoritative; city sim no auto-start
- Structured command results
- Undo/redo via CommandBus (Ctrl+Z / Ctrl+Y)
- DevGuard for direct `confirmPlacement`
- `docs/COMMAND_PIPELINE.md`
- Unit tests expanded (14+)

**Next:** Phase 4 — drive more UI from WorldState.interaction; migrate zone paint to commands.

---

## Phase 4 — Interaction SM

Replace placement boolean sprawl with InteractionState machine.  
`PlacementPreview` + `useInteractions` read WorldState.interaction.

---

## Phase 5–6 — Placement + spatial validation

Surface ValidationResult in UI (valid / warning / invalid).  
Extend checks: flood, road access, utilities (reuse engines where present).

---

## Phase 7 — Simulation clock

Unify year / sky / city game time under `WorldState.simulation.clock`.  
Gate `CitySimulationEngine.start()` on simulation mode.

---

## Phase 8–9 — Scenarios + KPIs

Scenario create/compare; KPIRegistry; event ring buffer; BEFORE/AFTER/DELTA.

---

## Phase 10 — UI redesign

Command-center IA: map-dominant; Build / Simulate / Analyze / Predict / Scenarios.  
Collapse competing panels (`CityOperatingSystem`, docks).

---

## Phase 11–12 — AI

UrbanAIEngine + NL bar (evolve `CommandBar` beyond geocoding).  
Reuse AQI Gemini patterns: propose → approve → command.

---

## Phase 13–15 — Perf, tests, polish

Workers, memoization, E2E place hospital flow, debug inspector, a11y.

---

## Acceptance gate (global)

Do not mark the rebuild complete until:

1. Map click / place / invalid reject / valid commit work  
2. Assets stay sync’d with WorldState  
3. Move / remove / rotate / undo / redo work  
4. Timeline mutates real sim state  
5. Scenarios + compare work  
6. KPIs from WorldState only  
7. AI never bypasses validation  
8. AQI / forecast / MapLibre intact  
9. No fake numbers / fake AI  
10. Tests pass; no console errors on critical paths  

---

## After each phase — report template

1. Files changed  
2. Architecture changes  
3. Features implemented  
4. Tests added / passed  
5. Existing functionality verified  
6. Remaining issues  
7. Next phase  

**Never claim “works” without a test or runtime check.**
