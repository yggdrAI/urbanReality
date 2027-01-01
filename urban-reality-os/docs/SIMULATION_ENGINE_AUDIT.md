# Urban Reality OS — Simulation Engine Audit

**Phase:** 1 — Architecture audit  
**Date:** 2026-09-18  
**Scope:** `urban-reality-os` (frontend under `server/src`, backends under `backend/`, `AQI_Forecasting/`, `server/`)  
**Entry point:** `server/src/main.jsx` → lazy `MapView` (not `App.jsx` / `Dashboard.jsx`)

---

## A. Current architecture

### Runtime shell

| Layer | Path | Role |
|-------|------|------|
| Bootstrap | `server/src/main.jsx` | Intro → `MapView` |
| Orchestrator | `server/src/components/MapView.jsx` | Map canvas, mode strip, AQI, sim UI (~large) |
| Map core | `server/src/engines/MapEngine.js` | MapLibre lifecycle |
| Layers | `server/src/engines/LayerEngine.js` + `layers/*Plugin.js` | Toggleable MapLibre plugins |
| City builder | `server/src/engines/city/CitySimulationEngine.js` | Day/time economy/citizens/zoning tick loop |
| Placement | `server/src/core/building/BuildingManager.js` | Live build engine (not legacy `BuildEngine.js`) |
| Year sim | `server/src/engines/SimulationEngine.js` | Year projection → `simulationState` |
| Twin | `server/src/engines/DigitalTwinEngine.js` + Cesium | Fidelity / 3D twin |
| AQI OS | `AqiMapWorkspace`, adapters, `AqiH3DeckOverlay` | Working forecast + hex surface |

### Mode model (`uiSlice.appMode`)

- **`explore`** (default) — map browsing, city markers, env layers  
- **`simulation`** — forces `buildMode`, terrain style, traffic/drainage; shows `CityGameHUD` + `UrbanIntelligenceUI` / `BuildPanel`  
- **`planning`** — mostly UI / OS assistant mode switch; weak binding to `PlanningEngine`  
- **`aqiMode`** — orthogonal flag; entering AQI exits simulation  

### Parallel stacks (problem)

1. **MapLibre LayerEngine** — primary map toggles  
2. **Urban Intelligence `LayerRegistry`** — prediction/NDVI/planning/build plugins registered separately in `useUrbanIntelligence`  
3. **Deck.gl mock analytics** — `DeckGLEngine` + `mockAnalyticsData` (unmounted geospatial UI)  
4. **AQI H3 deck overlay** — real, separate, keep  

---

## B. State flow

```
UI / panels / TimeSlider / BuildPanel
        │
        ▼
┌───────────────────┐     ┌──────────────────────────┐
│  Zustand store    │◄────│  Singletons (engines)    │
│  useMapStore      │     │  CitySimulationEngine     │
│  - uiSlice        │     │  BuildingManager          │
│  - mapSlice       │     │  SimulationEngine         │
│  - simulationSlice│     │  MapEngine / LayerEngine  │
│  - cityGameSlice  │     │  EventBus                 │
│  - env / auth     │     └──────────────────────────┘
└───────────────────┘
```

**Not composed into store:** `geoSlice.js` (exists; unused) → temporal/geospatial UI would no-op if mounted.

**Duplicated clocks:**

| Clock | Owner | Purpose |
|-------|--------|---------|
| Year | `mapSlice.year` + `SimulationEngine` | Demographic projection |
| Sky time | `TimeSlider` local + `MapEngine.setTime` | Lighting |
| City game time | `CitySimulationEngine._state.gameTime` | Builder day loop |
| AQI horizon | `uiSlice.aqiMapHorizon` | Forecast surface |
| Mock temporal | `TemporalSimulationEngine` | Dead / unmounted |

**Evidence:** `city:tick` → `useUrbanIntelligence` → `setCityGame`; placements → `EventBus` `build:*` → `BuildLayerPlugin`; year → `setSimulationState`.

---

## C. Map interaction flow

1. `useMapEngine` boots `MapEngine` + `LayerEngine`.  
2. `MapSyncHooks`: `useLayerSync`, `useFloodAnimation`, `useYearProjection`, `useInteractions`.  
3. **Explore click** (`useInteractions`): effectively gated by city-toggle layer hit-test; store `cityToggleMode` is not reliably respected (hardcoded path). Arbitrary map clicks often do nothing.  
4. **AQI clicks:** station pick → `aqiForecastStationId` (works).  
5. **Build placement:** `PlacementPreview` attaches MapLibre pointer events when placing — bypasses explore gate (works when simulation UI open).  
6. **Cesium twin active:** MapLibre canvas `pointerEvents: none` / hidden → placement/interactions freeze on MapLibre.  

---

## D. Simulation lifecycle

### 1. City builder (live)

- Initialized in `useUrbanIntelligence` on `mapReady`.  
- **`start()` + `setSpeed('normal')` immediately** — runs even in explore (CPU + sky-time contention).  
- UI HUD only when `appMode === 'simulation'`.  
- Bootstrap (`CityBuilderBootstrap`) boosts budget/camera on entering simulation.

### 2. Year projection (live, shallow)

- `TimeSlider` → `simulationEngine.setYear` → `simulationState`.  
- `useYearProjection` computes local `impactData` / `demographics` when `activeLocation` exists.  
- Does not drive city-builder placements or most map layers.

### 3. Temporal Deck timeline (scaffold)

- `TemporalSimulationEngine` + `SimulationTimeline.jsx` + geospatial panel — **never mounted** from `MapView` / `main`.  
- Depends on unwired `geoSlice`.

---

## E. Placement lifecycle

| Step | Component | Status |
|------|-----------|--------|
| Catalog | `BuildingRegistry.js` (`BUILDINGS`) | Working SOT |
| Select type | `BuildPanel` → `BuildingManager.setSelectedBuilding` | Working |
| Preview | `PlacementPreview.jsx` + `PlacementEngine.validatePlacement` | Working |
| Confirm | `BuildingManager.confirmPlacement` → `build:confirmed` | Working |
| Map paint | `BuildLayerPlugin` + `ProceduralPlacementRenderer` | Working |
| Persist | `localStorage` key `urbanReality.buildings.v1` | Working (client-only) |
| Undo/redo | `BuildingManager.undo` / `redo` | Exists in engine |
| Legacy | `engines/BuildEngine.js` | Dead (tests only) |
| Zoning brush | `paintZone` via city sim | Partial |

**Gaps vs target digital twin:** no structured `ValidationResult` surfaced in UI beyond basic validity; limited zoning/flood/utility checks; what-if KPI deltas not authoritative; no command transaction wrapping EventBus.

---

## F. Timeline lifecycle

| Control | Mutates | Real map/sim effect |
|---------|---------|---------------------|
| Year slider | `year` + `SimulationEngine` | Projection panels; year-aware heat |
| Sky time | `MapEngine.setTime` | Lighting |
| AQI horizon | `aqiMapHorizon` | Full NCR surface + H3 (coherent) |
| City clock | gameTime | Also calls `MapEngine.setTime` — **fights** sky slider |
| Mock temporal | — | None (unmounted) |

AQI horizon is the most coherent “timeline → data → map” pipeline. Simulation year/sky/city clocks are not unified.

---

## G. AI integration

| System | Path | Reality |
|--------|------|---------|
| AQI Gemini (grounded) | `server/services/aqiGeminiGrounding.js`, `AqiIntelligenceHub` | Working: proposes/interprets; does not mutate map |
| AQI ML | `AQI_Forecasting` via `/aqi-api` | Working |
| Rule AI | `engines/AIAssistant.js` | Rule + optional LLM text on city events |
| CityPlannerAI | `core/building/CityPlannerAI.js` | Exists; not full NL→command pipeline |
| PlanningEngine | worker + layer | Initialized; OS buttons mostly toast |
| CommandBar | `components/CommandBar.jsx` | **Geocoder only** (MapTiler), not AI command palette |
| Mock analytics | `mockAnalyticsData.js` | Fake |

**Rule:** AQI Gemini already follows “AI proposes, deterministic systems execute.” City simulation AI does not yet.

---

## H. Backend integration

| Service | Port | Role |
|---------|------|------|
| Vite UI | 5173 | Frontend |
| Express `backend/` | 5000 | City intel, OpenAQ, Overpass, auth |
| AQI FastAPI | 8000 | Forecast / ncr-map-surface |
| Gemini Node `server/` | 3001 | `/api/aqi-gemini/*` |

Buildings are **not** persisted server-side — only `localStorage`.

---

## I. Broken / disconnected functionality

1. `geoSlice` not in `useMapStore` — temporal/geo store API dead.  
2. Geospatial control panel / Draw toolbar / SimulationTimeline unmounted.  
3. Deck.gl analytics mock stack unused by MapView.  
4. Legacy `BuildEngine.js` unused.  
5. `App.jsx` / `Dashboard` not the running entry.  
6. Explore map click city-gate / hardcoded toggle — weak location select.  
7. Planning OS actions poorly bound to `PlanningEngine`.  
8. Dual LayerRegistry vs LayerEngine — two plugin worlds.  
9. City sim starts always on map ready — not gated by simulation mode.  
10. Suitability / some overlays use hardcoded mock infrastructure.  
11. Multiple competing “simulation” names confuse ownership.  
12. Many UI KPIs derived ad hoc in components (`deriveCityMetrics`) rather than one registry.

---

## J. Technical debt

- Overlapping engines with similar names  
- EventBus + Zustand + `window.__UR_*` globals  
- Oversized `MapView.jsx`  
- Auth mock paths mixed with real passport  
- Intentional empty `DeckGLEngine.destroy()` (WebGL safety)  
- Name collision: `economics.js` exports a `TimeSlider`  

---

## K. Recommended architecture

See `docs/SIMULATION_ARCHITECTURE.md`.

**Principle:** one authoritative **WorldState** + **CommandBus**; MapLibre remains a renderer adapter; AQI remains a parallel domain module.

```
USER ACTION → COMMAND → VALIDATE → WorldState → adapters → Map / UI / AI / KPI
```

AI never mutates WorldState directly.

---

## L. Files that should be modified (phased)

| Path | Why |
|------|-----|
| `server/src/simulation/**` (new) | WorldState, CommandBus, InteractionState, KPI |
| `store/useMapStore.js` + slices | Project WorldState; unify clocks/modes |
| `hooks/useUrbanIntelligence.js` | Gate sim start; wire command bus |
| `core/building/BuildingManager.js` | Command-backed place/undo (thin wrap) |
| `ui/build/PlacementPreview.jsx` / `BuildPanel.jsx` | Interaction state machine |
| `hooks/useInteractions.js` | Respect mode; select entity commands |
| `components/TimeSlider.jsx` | Single clock owner |
| `components/MapView.jsx` | Thin mode orchestration |
| `components/CityOperatingSystem.jsx` | Mode IA: Build / Simulate / Analyze… |
| Quarantine later | `BuildEngine.js`, mock geospatial stack |

---

## M. Files that should NOT be unnecessarily rewritten

| Path | Why |
|------|-----|
| `engines/MapEngine.js` | Stable MapLibre lifecycle |
| `engines/LayerEngine.js` + core plugins | Working toggles |
| `adapters/aqiForecastAdapter.js` (+ tests) | Live AQI contract |
| `components/AqiMapWorkspace.jsx`, AQI panels, H3 overlay | Working AQI OS |
| `utils/h3AqiSurface.js` | Hex math |
| `AQI_Forecasting/**` | ML backend |
| `server/services/aqiGeminiGrounding.js` | Grounded AI |
| `engines/DigitalTwinEngine.js` + Cesium scene | Twin path |
| `core/building/BuildingRegistry.js` | Catalog SOT |
| `vite.config.js` proxies | Isolates AQI |

---

## Scorecard

| Area | Verdict |
|------|---------|
| MapLibre + LayerEngine | Works |
| AQI + Gemini + H3 | Works |
| City builder + placement | Works in sim UI; engine always-on |
| Year / sky timeline | Partial; clock contention |
| Digital twin | Works when keyed |
| Deck analytics / Draw / Temporal | Scaffold / dead |
| Planning OS | Mostly UI |
| Authoritative WorldState | **Missing** |
| Typed command pipeline | **Missing** (EventBus only) |
| What-if BEFORE/AFTER | **Missing** |
| NL city builder | **Missing** (geocoder only) |

**Bottom line:** The platform has a working MapLibre + AQI digital twin surface and a real (if fragmented) city builder. It does **not** yet have a single authoritative simulation state or command pipeline — which is why UI controls often feel disconnected from “the world.”
