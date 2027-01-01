# Scenario Engine — Phase 6

## Lifecycle

```
ensureBaseline() → fork(baseId) → activate(id) → saveActive() → compare(a,b)
```

`ScenarioRegistry` stores isolated snapshots via `WorldState.exportScenario` / `importScenario` (schema 2.0).

## Baseline immutability

- Baseline id: `baseline`, `protected: true`
- Cannot delete baseline
- Fork deep-clones the base snapshot; edits belong to the fork
- Switching scenarios saves the previous active slot first

## Comparison

`compare(idA, idB)` reads **stored** snapshot fields:

- population, budget, assetCount, day

Unavailable pairs → `available: false` / label **Model unavailable**. No invented deltas.

## Snapshots

- `createSnapshot()` / `restoreSnapshot()` — JSON-safe, versioned via `SCHEMA_VERSION`
- Runtime-only objects are not serialized (WorldState export already strips them)

## UI

`ScenarioPanel` — fork, activate, save, compare table. Connects to existing EventFeed via `WorldState.pushEvent` (`SCENARIO_FORKED`, `SCENARIO_ACTIVATED`).
