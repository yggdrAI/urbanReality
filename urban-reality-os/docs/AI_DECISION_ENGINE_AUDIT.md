# AI Decision Engine Audit — Phase 6

**Date:** 2026-09-18  
**Scope:** `urban-reality-os` (reuse existing Gemini; no second stack)

## Existing AI capabilities

| Capability | Location | Notes |
|------------|----------|--------|
| Gemini urban analysis (proxy) | `server/src/utils/gemini.js` → `:3001/api/urban-analysis` | Free-text; weak schema |
| Gemini AQI grounding | `server/services/aqiGeminiGrounding.js` | Tool-calling + validators — **reuse pattern** |
| AQI Gemini client | `server/src/adapters/aqiGeminiClient.js` | Browser → server only |
| AIAssistant RuleEngine | `server/src/engines/AIAssistant.js` | Deterministic insights |
| AIAssistant Claude | same | **Client Anthropic key — do not extend** |
| OpenAI legacy | `backend/services/aiService.js` | Parallel; out of Phase 6 wire |

## Providers / env

- Server: `GEMINI_API_KEY`, `GEMINI_MODEL`, `VITE_GEMINI_BACKEND_URL` (client proxy only)
- Do **not** put Gemini keys in Vite

## ML / models (deterministic — AI must not impersonate)

- AQI LightGBM FastAPI (`AQI_Forecasting/`)
- TrafficSimulationEngine snapshots
- DrainageEngine / flood plugins
- UrbanScenarioEngine year curves (non-ML)

## Current AI UI

- `AICommandBar` — wired to UrbanAI → ProposalTransaction
- `AIProposalCard` — Preview / Apply / Dismiss
- `AIInsightPanel` — processing states
- `ScenarioPanel` — fork / activate / compare via ScenarioRegistry

## Scenario infrastructure

- `ScenarioRegistry` — real fork/compare/save on WorldState export/import
- Baseline protected; what-if forks isolated

## Phase 6 status

Implemented: provider abstraction, schemas, tools, proposal pipeline, ScenarioRegistry, docs, unit tests, browser E2E.
