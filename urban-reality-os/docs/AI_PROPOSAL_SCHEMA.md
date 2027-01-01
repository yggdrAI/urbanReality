# AI Proposal & Intent Schema — Phase 6

## Intent (`validateIntent`)

Required: `type` ∈ INTENT_TYPES

| Type | Notes |
|------|-------|
| BUILD_ASSET | `assetType` allowlisted |
| REMOVE_ASSET | Needs selection at proposal time |
| OPTIMIZE_MOBILITY | Analysis; no auto-commands without evidence |
| SCENARIO_MODIFICATION | Informational until safe command exists |
| COMPARE_SCENARIOS | Uses ScenarioRegistry |
| ANALYZE_AREA / QUERY | Context answer only |
| UNKNOWN | Rejected / soft query |

Coordinates must be finite if `location` present.

## Proposal (`validateProposal`)

```
{
  proposalId, title, description,
  actions: [{ commandType, payload, label }],
  assumptions[], evidence[], expectedImpacts[],
  warnings[], uncertainty, requiresApproval, createdAt, audit
}
```

Allowed `commandType` values only:

`PlaceAsset`, `RemoveAsset`, `PaintZone`, `EraseZone`, `SetInteractionMode`, `StartSimulation`, `PauseSimulation`, `SetSimulationTime`

## Transaction states

DRAFT → VALIDATING → READY → APPLYING → APPLIED | FAILED | REJECTED

Multi-action: validate all, then execute; on failure undo prior commands when supported.

## Approval

`requiresApproval !== false` → UI Apply required. Reject leaves WorldState unchanged.
