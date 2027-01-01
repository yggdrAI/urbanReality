# UrbanReality — Government Pitch and 12-Minute Demo

This script only uses controls that exist in the build. Where a step depends on data that has not been
supplied yet (a real historical event, authoritative agency files), the script says so and shows the
empty state. Do not substitute test fixtures, invented numbers, or the smoke-test event in a demo.

## Before the demo

1. `npm run dev`, open `http://localhost:5173`, choose **Simulation → Intelligence**.
2. Header strip: pick the run mode.
   - **Production** if the AQI forecast (:8000) and backend (:5000) are running.
   - **Demonstration** otherwise. The header reads `MODE: DEMONSTRATION` and the environment panel reads
     `DEMONSTRATION — OFFLINE BY DESIGN`, so a stopped service is not presented as a failure.
   - **Validation** only after **Freeze snapshot** has been pressed; the header then shows the snapshot
     date and hash, and warns if the data has drifted from it.
3. Workspace role menu: start on **All workspaces**. Say once that it is not a login — it limits which
   unsigned actions this browser accepts.

## The honest pitch (use at 1:00)

These are the current values from the build (`hub.readiness()` and `hub.gaps()`), not illustrative ones.

```text
URBANREALITY · Delhi NCR readiness 31%

Wards                    MISSING      unlocks 7 workflows
Road network             SCREENING    unlocks 5
Drainage                 SCREENING    unlocks 5
Rainfall observations    MISSING      unlocks 3
Buildings                MISSING      unlocks 4
Hospitals                SCREENING    unlocks 4
Population               DERIVED      unlocks 4
Administrative boundary  SCREENING    unlocks 3
Evacuation routes        SCREENING    unlocks 3
Environmental stations   MISSING      unlocks 3
Schools                  MISSING      unlocks 3
Land use                 DERIVED      unlocks 3

Dimensions: spatial 15% · infrastructure 29% · environment 0% · population 70%
            administrative 30% · operational 33% · model calibration 0%
```

Say:

> "The platform deliberately refuses to call Delhi NCR government-ready until the underlying datasets meet
> the required evidence standard. Model calibration is 0% because no historical event has been registered
> and scored yet. Every causal link is still a hypothesis. We show you that instead of a 90%."

The figure moves only when an agency file is registered as Authoritative or an event is validated. There is
no control that raises it otherwise.

## 12-minute script

| Time | Beat | Where | What to show and say |
|------|------|-------|----------------------|
| 0:00 | City | Simulation → **Intelligence** | Delhi NCR twin. Point at the header: run mode, snapshot, environment status. |
| 1:00 | Honesty | Govern → **Readiness**, then Proof → **Data gaps** | 31% and the dimension rows. Click **Drainage**: current status, required dataset, recommended authority, workflows unlocked, request status `NOT REQUESTED`. Press **Generate data request** and show the letter. "UrbanReality also manages its own data modernisation." |
| 2:00 | Decision | AI command bar (`Ctrl K`) | Ask *"Where should we improve flood resilience?"* The answer is a proposal card, not an action. |
| 3:00 | Evidence | Proof → **Flood slice**, then **Evidence** | The slice says *"This flood scenario is not running against verified regional data."* Walk the chain: flood exposure → flood/drainage model v1 → rainfall → drainage → population. Click each input: it shows what is loaded and, if nothing, which agency file is still needed. |
| 4:00 | Scenario | Risk → **Stress** | Set rainfall +80%, population +20%, peak traffic +20%, **Run stress test**. One zone-model run with all three shocks; outputs are labelled Simulated / Modeled. (What-if → **What-if** changes one driver at a time.) |
| 5:30 | Cascade | Risk → **Cascade** → **Run city cascade** | Rainfall → flood → road → traffic → emergency access. Each step shows its evidence status from the causal registry: *Modeled* or *Causal hypothesis*. Nothing reads *Strong* until it is validated against registered events. Then Proof → **Causal**: CR-0001…0005 are HYPOTHESIS; promotion needs a named reviewer and the documented methodology (UR-CAUSAL-METHOD-1). |
| 7:00 | Mission | Govern → **Mission** | Objective *Reduce flood exposure*, budget ceiling ₹100 Cr, **Search scenarios**. It returns several packages with trade-offs and "does not choose one". |
| 8:30 | Governance | Proposal card → role menu | A strategic proposal needs **planner review, then commissioner approval**. Switch role to *Planner*, approve; switch to *Commissioner*, approve. Try approving an emergency dispatch as Commissioner: refused — only a disaster officer can. The approved proposal is filed under Govern → **Decisions**. |
| 9:30 | Historical proof | Proof → **Events**, **Replay**, **Validation** | **Only with a real registered event.** Replay T−24h … T+12h: what was known, what today's model predicts, what was observed (hidden before the observation hour). **Show on map**: blue predicted, red observed, purple overlap. **Run evaluation**: IoU, precision, recall, false-positive/negative area, population error, then the report with status *VALIDATED FOR THIS EVENT* or *NOT VALIDATED FOR THIS EVENT*. **Without a real event**, show the empty registry and the registration form, and say this is the next milestone. |
| 11:00 | Outcome | Govern → **Decisions**, Insight → **Outcomes** | Predicted → implemented → observed → error → model evaluation. Recording an outcome does not retrain anything; a model change goes through Proof → **Validation** → *Open model change request* (engineer review, separate approver, offline validation). Production release is refused in-app. Decision value (impact per ₹ crore) appears only once predicted, observed, and cost are all filed. |
| 12:00 | Close | — | *"UrbanReality is not a map of a city. It is a controlled environment in which a city can understand conditions, test interventions, document decisions, and measure whether those decisions actually worked."* |

## What must happen before 9:30 can be shown for real

One validated vertical, in this order:

1. **Choose one test zone** and obtain its authoritative boundary, road network, drainage GIS, and
   population from the owning agencies (use the Data gaps letters).
2. **Choose one documented historical flood** in that zone with: agency report, hourly rainfall
   (IMD station or gridded product), an observed flood extent (survey or satellite), road closures, and
   affected population.
3. **Register it** in Proof → Events with its source files (hashed) and acceptance criteria declared
   *before* scoring. It becomes `EVENT-0001`, immutable, with a SHA-256 snapshot.
4. **Replay and evaluate.** Whatever the status, publish the report. "Not validated for this event" is a
   legitimate, useful result.
5. Only then may the product say: *"UrbanReality has been validated against a real historical event in
   this area."* It still does not say "validated universally".

## Questions to expect

- **"Why 31%?"** — Every missing or screening layer is listed with the agency that holds it and the
  workflows it unblocks.
- **"How accurate is it?"** — Accuracy is not typed in. It is measured per registered event, against
  criteria declared before scoring. Today there are zero registered events, so there is no accuracy claim.
- **"Does it learn from outcomes?"** — Not automatically. Observed error opens a governed model change
  request; a new version needs engineer review, offline validation, and a different approver.
- **"What if the servers are down?"** — The environment panel shows which services are offline and what
  still works. Historical, event, and simulation workflows keep running.
