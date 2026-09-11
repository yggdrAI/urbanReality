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
| `firms_coverage_flag` | Successful raw-file date span **and** station within `source_radius_km` of ingest bbox | Treating missing coverage as zero fires; date-only checks | **SAFE** — time + bbox/radius (`FirmsCoverageRegion`); uncovered ≠ observed-zero |
| Weather (training) | Archive merge at t | Using t+h archive as if known at t | **INTERIM RISK for ops skill** — labelled `historical_observation`; not a classic label leak into features at t, but optimistic for 72h ops |
| Weather (inference) | Forecast at t+h injected into schema | Using observed future weather | **SAFE for ops** if forecast API used; see `docs/WEATHER_MODES.md` |
| AQI | CPCB from concentrations at same row | Using future pollutants | **SAFE** |
| Scaling / medians | Train-split medians in model bundle | Fit on full data including test | **SAFE** — medians from train; do not refit on test |
| Feature selection | Optuna / importance | Tuning on test | **SAFE** — Optuna fits train, scores valid (`src/tune.py`) |
| Chronological split | 70/15/15 by time | Random shuffle | **SAFE** |
| Walk-forward | Implemented in `src/walk_forward.py`; reports in `reports/walk_forward.csv` | Production family still selected on chronological valid MAE | **SAFE** — fold models are report-only |
| Train / ablation / pathway fit | Fit on `split.train`, score `split.valid` | ~~Former bug: fit on train+valid then score valid~~ | **FIXED** — same protocol as `tune.py`; `tests/test_ml_protocol_bugs.py` |
| Ablation / pathway selection | Valid MAE | Test peeking | **SAFE** — winner from held-out validation after train-only fit |
| Conformal widths | Train-only clone residuals on valid | Scoring a train+valid-fit model on valid | **FIXED** — `conformal_width` always refits train-only |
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

## Selection / conformal protocol (code-level)

**Fixed (2026-09):** `train.py`, `ablation.py`, and `pollutant_pathway.py` previously concatenated train+valid before `fit`, then reported validation MAE on that same valid slice. That contaminated ablation/pathway/ensemble *selection* (not the chronological test metrics in `evaluate.py`). All three now fit train-only and score valid, matching `tune.py`. `forecast.conformal_width` refits a clone on train and measures residuals on valid so interval widths are not understated by in-sample residuals.

**Recursive rollout:** `forecast_station` updates `aqi` lag/roll columns from the growing prediction history (`src/recursive_features.py`). Calendar features update even when forecast weather is unavailable.

---

## Conclusion

Core feature construction is **temporally leakage-safe** under the stated rule. Selection and conformal calibration now follow a train-fit / valid-score protocol. Remaining work is **forecast-aware training/evaluation** and **walk-forward family selection**, not fixing lag/roll label leaks.
