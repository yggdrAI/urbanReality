# AI Decision Engine — Phase 6

## Architecture

```
USER → AICommandBar → UrbanAI → Provider.interpretIntent (schema)
                              → Provider.generateProposal (schema)
                              → ProposalTransaction.load
USER → Apply → ProposalTransaction.validateAll → CommandBus.dispatch → WorldState
```

AI never mutates WorldState. CommandBus is the only authority for state-changing actions.

## Providers

| Provider | Role |
|----------|------|
| `RuleBasedUrbanAIProvider` | Deterministic NL → intent/proposal |
| `GeminiUrbanAIProvider` | Optional Gemini intent assist; **proposals always rule-built** so impacts are not invented |
| `LocalUrbanAIProvider` | Future |

Interface methods: `interpretIntent`, `generateProposal`, `explainImpact`, `analyzeScenario`, `answerQuestion`.

## Orchestrator

`UrbanAI` (`server/src/simulation/ai/UrbanAI.js`):

- UI states: IDLE → THINKING → RETRIEVING_DATA → ANALYZING → PROPOSAL_READY | ERROR | UNAVAILABLE
- On Gemini/API failure: returns `Urban AI unavailable` — simulation continues
- Applies via `ProposalTransaction.apply` only

## Evidence

Every proposal carries `evidence[]` with `{ source, detail, available }`. Missing models use **Model unavailable** / **Insufficient evidence** — never fabricated confidence.

## Optimization

`UrbanOptimizationEngine` scores candidate locations against explicit objectives. Missing metrics stay null; no forced “AI best pick.”

## Cost control

`buildAIContext()` sends compact summaries only. Deeper data via read-only tools.

## Audit

`ProposalTransaction.getAuditTrail()` records load / reject / apply / fail events.
