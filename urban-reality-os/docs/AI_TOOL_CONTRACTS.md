# AI Tool Contracts — Phase 6

All tools are **read-only**. Mutation requires proposal → validation → human Apply → CommandBus.

| Tool | Args | Returns |
|------|------|---------|
| `getWorldSnapshot` | — | Compact `AIContext` (not full WorldState) |
| `getSelectedEntity` | `{ id? }` | Asset or null |
| `getKPI` | `{ key }` | KPIRegistry entry |
| `getNearbyAssets` | `{ lng, lat, radiusDeg? }` | Asset list (capped) |
| `getScenario` | `{ id? }` | ScenarioRegistry entry |
| `compareScenarios` | `{ a?, b? }` | ScenarioRegistry.compare result |
| `validatePlacement` | `{ assetType, location? }` | Feasibility hints; full check deferred to PlaceAssetCommand |
| `listAssetTypes` | — | Allowlisted types |

Forbidden:

- Arbitrary JS execution
- Direct WorldState mutation
- Raw DB writes
- Invented forecast numbers

Implementation: `server/src/simulation/ai/tools.js`
