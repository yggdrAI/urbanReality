# Data Leakage Audit

**Date:** 2026-09-11  
**Scope:** Features, FIRMS, regional transport, weather, AQI, scaling, splits, HPO, inference.  
**Automated proof:** `tests/test_leakage.py`

## Rule

At prediction origin time **t**, a feature may use only:

1. Observations at or before **t**, and/or  
2. Legitimate forecasts that would have been available at **t** (calendar; current Open-Meteo forecast at inference).

Targets (`target_aqi_h*`) may use future AQI and must **never** enter the model matrix.

---

## Component review

| Component | Mechanism | Leakage risk | Verdict |
| --- | --- | --- | --- |
| Lag features | `groupby(station).shift(+lag)` | Using negative shift | **SAFE** — positive lag only; proven by spike test |
| Rolling features | `rolling(..., min_periods)` on past+present | `center=True` or expand to future | **SAFE** — trailing window through t only |
| Targets | `shift(-h)` | Feeding targets as features | **SAFE** — excluded via `feature_columns()` / catalog |
| Calendar | Functions of timestamp | Using unknown future events | **SAFE** — deterministic clock |
| Regional transport | Same-timestamp neighbour IDW | Using neighbour at t+k | **SAFE** — contemporaneous only; spike test |
| FIRMS | Rolling lookbacks on fires with `hour <= t` | Including fires after t | **SAFE** — aligned then rolling past; spike test |
| `firms_coverage_flag` | Temporal coverage windows | N/A (metadata) | **SAFE** — not a future observation |
| Weather (training) | Archive merge at t | Using t+h archive as if known at t | **INTERIM RISK for ops skill** — labelled `historical_observation`; not a classic label leak into features at t, but optimistic for 72h ops |
| Weather (inference) | Forecast at t+h injected into schema | Using observed future weather | **SAFE for ops** if forecast API used; see `docs/WEATHER_MODES.md` |
| AQI | CPCB from concentrations at same row | Using future pollutants | **SAFE** |
| Scaling / medians | Train-split medians in model bundle | Fit on full data including test | **CHECK** — bundles store train medians from training path; do not refit on test |
| Feature selection | Optuna / importance | Tuning on test | **SAFE when Optuna unused or train/valid only** — default pipeline does not tune on test |
| Chronological split | 70/15/15 by time | Random shuffle | **SAFE** |
| Walk-forward | Implemented in `src/walk_forward.py`; reports in `reports/walk_forward.csv` | Production family still selected on chronological valid MAE | **SAFE** — fold models are report-only |
| Ablation | Valid MAE for A–D | Test peeking | **SAFE** — winner from validation |
| Conformal widths | Valid residuals | Test residuals for widths | **SAFE** — validation split |
| Scenarios | Perturb features | Causal claims | **N/A** — labelled MODEL SCENARIOS |

---

## Known non-leakage limitations (honesty)

1. **INTERIM pollution extract** (2016-01-01 → 2019-02-23): do not claim final operational 72h skill.  
2. **Training weather mode** is historical observation at t, not historical forecast as-of t. Inference injects current forecast into contemporaneous columns — schema-compatible serving, not yet forecast-aware retraining.  
3. **Regional neighbours at t** assume co-temporal reporting; delayed neighbour publication is an operational data issue, not training label leakage.  
4. Ablation winner **C > D** must not be altered by leaking test labels into D.

---

## Feature-schema validation (pre-retrain gate)

Before promoting any new production model:

1. Run `pytest tests/test_leakage.py`.  
2. Confirm every production feature name is in the built feature catalog / table.  
3. Confirm no `target_*` column is in `registry["features"]`.  
4. Confirm split method remains chronological (or walk-forward), never shuffled i.i.d. on the full series.

Automated checks live in `tests/test_leakage.py` (`test_targets_excluded_from_feature_matrix`, `test_future_spike_cannot_enter_lag_or_roll`, `test_regional_ignores_future_neighbour`, `test_firms_ignores_future_fires`).

---

## Conclusion

Core feature construction is **temporally leakage-safe** under the stated rule. Remaining work is **forecast-aware training/evaluation** and **walk-forward selection**, not fixing lag/roll label leaks.
