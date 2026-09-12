# Pre-Training Model Audit

**Scope:** Validate readiness to train on the new CPCB NCR / unified archives.  
**Constraints honored:** no retrain, no architecture change, no downloads, no raw edits, no hyperparameter search, no accuracy claims.

**Evidence sources:** `data/processed/unified/unified_station_hourly.parquet`, `config/config.yaml`, `src/train.py`, `src/forecast.py`, `src/evaluate.py`, `src/splits.py`, `src/feature_engineering.py`, `src/baselines.py`, `src/ablation.py`, `src/factors/*`, `src/aqi_calculator.py`, existing `model_table.parquet`, docs listed in the request.

---

## Executive Verdict

**READY AFTER FIXES**

The unified / primary pollution archives are internally consistent enough to *support* training, but the **current on-disk `model_table.parquet` is stale** (2016–2019, 6 stations) and must be rebuilt from the new primary path **before** any training run. Four `locations.yaml` stations are also absent from unified due to failed name matching despite CPCB coverage.

Do **not** train against the existing `model_table.parquet` / trained joblibs and claim results for the 2019–2025 CPCB archive.

---

## Dataset Integrity

| Check | Result |
| --- | ---: |
| Unified path | `data/processed/unified/unified_station_hourly.parquet` |
| Rows | **1,887,913** |
| Stations | **34** |
| Date range | **2019-01-01 05:00 → 2026-01-01 05:00** Asia/Kolkata |
| Duplicate `station_id`+`timestamp` | **0** |
| Per-station chronological order | **OK** (0 stations unsorted) |
| Global timestamp sort | Not monotonic (expected: multi-station interleaved) |
| Modal Δt | **1.0 hour** |
| `aqi` / `target_aqi_*` on unified | **Absent** (by design — AQI/targets created in preprocess/FE) |
| Weather join miss | **0%** (`temperature` etc.) |
| Road density miss | **0%** |
| Pollutant missingness (approx.) | pm25 1.3%, pm10 4.1%, no2 2.7%, so2 11.9%, co 4.4%, o3 3.4%, nh3 14.6% |

Primary pollution (config): ~**3,056,055** rows / **56** station_ids (includes `UNMATCHED_*`).

**Stale training artifact (critical):**

| Artifact | Rows | Stations | Span |
| --- | ---: | ---: | --- |
| `data/processed/model_table.parquet` | 165,565 | **6** | 2016-01-01 → 2019-02-23 |
| Has `fire_*` | yes | | |
| Has `road_density_km_per_km2` | **no** | | |

`train.py` / `evaluate.py` / `forecast.py` all load **`model_table.parquet`**, not the unified parquet directly.

---

## Missing 22 Stations

### Accounting

| Set | Count |
| --- | ---: |
| Primary pollution `station_id`s | 56 |
| Unified (yaml-matched only) | 34 |
| Difference | **22** |
| `locations.yaml` stations | 38 |
| Yaml stations missing from unified | **4** |

The **22** are **not** random drops: unified build used `yaml_matched == 1`. Every excluded ID is `UNMATCHED_*` (name did not map to `locations.yaml`).

### The 22 excluded (`UNMATCHED_*`)

| station_id | station_name_raw | Approx rows | Coverage | Should include? |
| --- | --- | ---: | --- | --- |
| UNMATCHED_ASHOK_VIHAR | Ashok Vihar, Delhi - DPCC | 59,959 | 2019→2026 | Only if added to `locations.yaml` + coords |
| UNMATCHED_AYA_NAGAR | Aya Nagar, Delhi - IMD | 59,448 | 2019→2026 | Same |
| UNMATCHED_BURARI_CROSSING | Burari Crossing, Delhi - IMD | 40,669 | 2019→2026 | Same |
| UNMATCHED_CHANDNI_CHOWK | Chandni Chowk, Delhi - IITM | 30,303 | 2020-11→2025-12 | Same |
| UNMATCHED_CRRI_MATHURA_ROAD | CRRI Mathura Road, Delhi - IMD | 58,535 | 2019→2026 | Same |
| UNMATCHED_DTU | DTU, Delhi - CPCB | 59,176 | 2019→2026 | Same |
| UNMATCHED_IGI_AIRPORT_T3 | IGI Airport (T3), Delhi - IMD | 55,888 | 2019→2026 | Same |
| UNMATCHED_IHBAS_DILSHAD_GARDEN | IHBAS, Dilshad Garden, Delhi - CPCB | 58,329 | 2019→2026 | Same |
| UNMATCHED_IIT | IIT Delhi, Delhi - IITM | 727 | 2025-12 only | Low priority (tiny span) |
| UNMATCHED_JAWAHARLAL_NEHRU_STADIUM | Jawaharlal Nehru Stadium, Delhi - DPCC | 59,682 | 2019→2026 | **YES → map to DEL_JLN** |
| UNMATCHED_KNOWLEDGE_PARK_V | Knowledge Park - V, Greater Noida - UPPCB | 56,319 | 2019-06→2026 | Only if yaml station added |
| UNMATCHED_NAJAFGARH | Najafgarh, Delhi - DPCC | 58,115 | 2019→2026 | Only if yaml + coords |
| UNMATCHED_NEHRU_NAGAR | Nehru Nagar, Delhi - DPCC | 60,782 | 2019→2026 | Only if yaml + coords |
| UNMATCHED_NORTH_CAMPUS_DU | North Campus, DU, Delhi - IMD | 57,571 | 2019→2025-12 | Only if yaml + coords |
| UNMATCHED_NSIT_DWARKA | NSIT Dwarka, Delhi - CPCB | 60,132 | 2019→2026 | Only if yaml + coords |
| UNMATCHED_PUSA | Pusa, Delhi - IMD | 56,063 | 2019→2025-12 | **YES → map to DEL_PUS** |
| UNMATCHED_ROHINI | Rohini, Delhi - DPCC | 60,734 | 2019→2026 | **YES → map to DEL_ROH** |
| UNMATCHED_R_K_PURAM | R K Puram, Delhi - DPCC | 59,626 | 2019→2026 | **YES → map to DEL_RKP** |
| UNMATCHED_SECTOR_116 | Sector-116, Noida - UPPCB | 55,334 | 2019-06→2026 | Only if yaml station added |
| UNMATCHED_SECTOR_16A | Sector- 16A, Faridabad - HSPCB | 42,062 | 2019→2024-11 | Only if yaml station added |
| UNMATCHED_SHADIPUR | Shadipur, Delhi - CPCB | 59,650 | 2019→2026 | Only if yaml + coords |
| UNMATCHED_SIRIFORT | Sirifort, Delhi - CPCB | 59,038 | 2019→2026 | Only if yaml + coords |

**Reason excluded:** `yaml_matched=0` — no trusted coordinates / project `station_id` without inventing metadata.

### Four yaml stations missing from unified (should be fixed)

| YAML ID | YAML name | CPCB raw name present | Action |
| --- | --- | --- | --- |
| DEL_JLN | JLN Stadium, Delhi | Jawaharlal Nehru Stadium, Delhi - DPCC | Fix name crosswalk |
| DEL_PUS | Pusa Campus, Delhi | Pusa, Delhi - IMD | Fix name crosswalk |
| DEL_RKP | RK Puram, Delhi | R K Puram, Delhi - DPCC | Fix name crosswalk |
| DEL_ROH | Rohini Sector 16, Delhi | Rohini, Delhi - DPCC | Fix name crosswalk |

---

## Target Definition

| Stage | What happens |
| --- | --- |
| Raw CPCB yearly | Pollutant **concentrations** (pm25, pm10, …) |
| Unified | Concentrations + weather + roads; **no AQI column** |
| Preprocess (`add_aqi_columns`) | Hourly **nowcast** CPCB NAQI from concentrations (`config.aqi.hourly_nowcast: true`) |
| Feature engineering | `target_aqi_h{h} = aqi.shift(-h)` per station |
| Train / evaluate / forecast | Predict **`target_aqi_h{h}`** (future AQI), not PM2.5 directly (unless pathway experiment) |

**Documented target:** 72h hourly CPCB NAQI (0–500).  
**Actual ML target:** same, via nowcast AQI at t+h.  
**Mismatch to note:** Official CPCB AQI uses **24h** (8h CO/O3) averages; the model uses **hourly nowcast** sub-indices (documented in `docs/FEATURES.md` / `aqi_calculator.py`). Not a bug if intentional; do not confuse with `cpcb-aqi-ncr.csv` AQI values.

Pathway module (`pollutant_pathway.py`) can predict pollutants then convert to AQI — separate experiment, not default train target.

---

## Temporal Split

Implemented in `src/splits.py` → `chronological_split`:

- Sort by timestamp; unique timestamps; cut at **70% / 85%** of unique times (`train_ratio=0.70`, `valid_ratio=0.15`).
- Train: `t ≤ cutoff_train`; Valid: `(cutoff_train, cutoff_valid]`; Test: `t > cutoff_valid`.
- **No random row shuffle.** Walk-forward uses `TimeSeriesSplit`.

**Gaps / embargo:** **None** between train/valid/test (adjacent hours can sit across the cut). Medium leakage risk for highly autocorrelated series — not a hard failure, but worth noting.

**Exact calendar cutoffs** depend on the feature table span after rebuild (will differ from old 2016–2019 model_table).

**Horizons (config):** direct `[1, 6, 12, 24, 48, 72]`; recursive fills other 1…72 via h=1 model.

---

## Leakage Audit

| Feature class | Classification | Risk |
| --- | --- | --- |
| Lags `*_lag_*h` | historical lag | **Safe** (shift ≥1) |
| Rolling `*_roll_*` | rolling historical through t | **Safe** (includes t, not future) |
| `target_aqi_h*` | future label | Excluded from features |
| Static roads | static | **Safe** |
| Calendar / holidays | future-known (gazetted) | **Low** if scope flags respected |
| Weather at t | same-time historical_observation | **Train/serve:** `training_alignment=target_horizon` shifts weather to t+h as forecast *proxy* — intentional, not observation leakage |
| Fire features | historical detections ≤ t | **Safe** if `add_fire_features` used; coverage flag required |
| Fillna medians in train | train-only in `train.py` | **Safe** for training protocol |
| `dispersion`/`dust`/`traffic` `fillna(median)` during FE | computed on **full** series before split | **MEDIUM** — global median can leak tiny distribution info into early rows |
| Seasonal naive (implementation) | uses ceil(h/24) lag | **Safe** (comments document rejection of leaking `y(t+h-24)` for h&lt;24) |

**Targets never enter feature matrix** (`feature_columns` blocks `target_*`).

---

## Forecasting Logic

| Mode | Implementation |
| --- | --- |
| Direct | Separate models for horizons in `direct_horizons` |
| Recursive | Non-direct hours use **h=1** model + `recursive_features` updating aqi lag/roll |
| Ensemble / seq2seq | Ensemble optional; LSTM optional/off |

**Checks:**

- Horizon indexing: `target_aqi_h{h}` with `shift(-h)` — consistent.
- Recursive updates aqi history from predictions — present.
- Inference injects **forecast weather** at target hour — aligned with `target_horizon` training option.
- **Bug/risk:** On-disk models were trained on **old** feature schema/span; forecasting with new features without retrain = train/inference mismatch.

No redesign recommended in this audit; rebuild features + retrain first.

---

## Evaluation

`evaluate.py`: chronological **test** only; metrics MAE, RMSE, R², sMAPE, MAPE (when defined); baselines + each `*_h{h}.joblib`.

Also: walk-forward, error_analysis, ablation valid MAE selection.

**Issues:**

- Current metrics on disk reflect **INTERIM 2016–2019 / 6-station** table — **not** transferable to new archive.
- No station-wise / seasonal / AQI-category breakdown required in default evaluate (partial vs wishlist).
- Ablation reports test metrics “for transparency” but selects on valid — documented.

Do **not** cite existing comparison CSVs as skill on the CPCB 2019–2025 unified data.

---

## Baselines

Implemented and used in train/evaluate:

| Baseline | Definition (leakage-safe) |
| --- | --- |
| Persistence | `aqi(t+h) ≈ aqi(t)` |
| Seasonal naive | `aqi(t - (24⌈h/24⌉ - h))` |
| Moving average | rolling mean of aqi through t (window 24) |

**Adequate** as minimum bars. Must be re-run after feature rebuild.

---

## Ablations

Current sets (`ABLATION_SETS`):

| Code | Contents |
| --- | --- |
| A | Pollution (+ basic temporal) |
| B | + weather |
| C | + regional / dispersion (not “spatial roads only”) |
| D | + fires, traffic proxies, **road spatial**, industry, construction, dust, holidays, interactions |

**Gap vs desired A–E:** There is **no** clean “+spatial only” between weather and fires; roads live inside D with fires. Desired sequence can still be approximated by column subsets, but code does not currently expose E as a separate named set beyond D.

Do not run ablations until `model_table` is rebuilt.

---

## FIRMS Integration

| Topic | Finding |
| --- | --- |
| In unified parquet? | **No** (full build deferred fires for cost) |
| Where added? | `assemble_multifactor_features` → `add_fire_features` during `build_feature_table` |
| Sample proof | `unified_sample_week.parquet` successfully joined fires (100% coverage rows in sample window) |
| Sources | `data/interim/fires/firms_north_india_YYYY.parquet` (2016–2024) |
| Expected features | ring counts/FRP, influence index, `firms_coverage_flag` |
| Join strategy | station lat/lon + timestamp; detections with acquisition ≤ t; coverage windows |
| Leakage risk | **Low** if coverage flag respected; **do not** use post-t detections |
| Required change before train | None major — ensure FE path runs with `include_fires=True` and interim FIRMS present |

---

## Model Architecture

| Aspect | Current |
| --- | --- |
| Type | Tabular regressors: HistGB, RF, XGB, LGBM (+ optional CatBoost/LSTM) |
| Input | Flat feature vector at origin t (lags/rolls already expanded) |
| Sequence length | N/A for trees; LSTM lookback 72 if enabled |
| Outputs | Scalar AQI per direct horizon model |
| Loss | Default regressor losses (MSE/GB equivalents) — not custom AQI loss |
| Regularization | depth/leaves/l2 as coded |
| Ensemble | Separate module; not auto-promoted historically |
| Fillna | Train medians stored in joblib bundle |

**Internal correctness:** Train-only fit + valid selection protocol is coherent after prior ML-protocol fixes. **Stale artifacts** are the blocking inconsistency, not the tree architecture itself.

---

## Uncertainty

`conformal_width` in `forecast.py`:

- Chronological split
- **Refit clone on train only**
- Absolute residual quantile on **valid**
- Applied as ±width clipped to [0, 500]

**Defensible as split-conformal residual intervals** under exchangeability assumptions (weak for time series). Coverage is **nominal**, not empirically certified for the new data until recalibrated after retrain.

No claim of calibrated coverage in this audit.

---

## Compute Estimate

Assumptions: ~1.9M unified rows → after FE possibly 1–2M usable rows × ~200–400 features; 6 direct horizons; LightGBM/HistGB primary; CPU laptop.

| Resource | Estimate |
| --- | --- |
| RAM | **16–32 GB** recommended for full FE + train (8 GB risky) |
| Disk | Feature table likely **several GB**; keep headroom |
| CPU train (one family, 6 horizons) | **~0.5–3 hours** on a modern multi-core laptop (order-of-magnitude) |
| Full pipeline (FE + all enabled models + ablation + walk-forward) | **~3–12+ hours** CPU |
| GPU | Not required for default trees; LSTM optional |
| Laptop feasible? | **Yes** with `--fast` / station subset first; full run overnight-friendly |

---

## Critical Fixes

### MUST FIX before training on the new archive

1. **Rebuild** `hourly_station.parquet` + `model_table.parquet` from current `paths.raw_pollution` (CPCB NCR hourly) via preprocess + feature engineering — **do not train on the 2016–2019 6-station `model_table`**.
2. Confirm FE includes fires from interim FIRMS and road spatial columns.
3. Fix name crosswalk for **DEL_JLN, DEL_PUS, DEL_RKP, DEL_ROH** (or accept 34-station training explicitly in docs).

### SHOULD FIX

4. Document / optionally expand `locations.yaml` for other high-coverage unmatched stations (coords required — do not invent).
5. Consider a small embargo gap between train/valid/test.
6. Align ablation naming with pollution→weather→spatial→fires progression if experiments require that story.

### OPTIONAL

7. Materialize fire columns into unified parquet for offline analysis (not required for train path).
8. Station-wise / seasonal evaluation reports.

---

## Recommended Training Sequence

**Do not execute these phases in this audit.**

**PHASE 0 — Data wiring (required)**  
Rebuild processed hourly + `model_table` from CPCB primary; fix 4 station matches if desired.

**PHASE 1 — Baselines**  
Train/evaluate persistence, seasonal_naive, moving_average on new chronological test.

**PHASE 2 — Core ML without emphasizing new externals**  
Train configured tree models (or ablation A/B) on rebuilt table.

**PHASE 3 — Confirm FIRMS in FE**  
Ensure fire features populate; spot-check coverage flags on stubble months.

**PHASE 4 — Full external model**  
Train with D_full_external / production family.

**PHASE 5 — Ablation A–D**  
`run_ablation` on rebuilt table; select on valid only.

**PHASE 6 — Untouched test**  
`evaluate_test` once; no retuning on test.

**PHASE 7 — Uncertainty**  
Regenerate conformal widths from train→valid; report empirical coverage on test separately if desired.

**PHASE 8 — Baseline comparison**  
Require ML to beat persistence/seasonal_naive on agreed horizons before promotion.

---

## Final answers (checklist)

1. **Dataset ready?** Unified yes for joins; **training table not yet** → rebuild FE first.  
2. **Why 22/56 lost?** Filtered `yaml_matched=0` (`UNMATCHED_*`); plus 4 yaml IDs failed name match.  
3. **Prediction target?** Future hourly **nowcast CPCB AQI** (`target_aqi_h{h}`).  
4. **Train/valid/test?** Chronological 70/15/15 on unique timestamps (exact dates after rebuild).  
5. **Leakage?** Lag/roll/targets OK; mild FE global-median risk; no embargo.  
6. **Forecasting bugs?** Logic coherent; **stale model/feature mismatch** if used as-is.  
7. **Evaluation bugs?** Protocol OK; **metrics on disk are for old INTERIM table**.  
8. **Baselines adequate?** Yes (persistence / seasonal / MA).  
9. **FIRMS safe?** Yes via FE with coverage flags; not in full unified parquet.  
10. **Architecture correct?** Tree multi-horizon design internally consistent.  
11. **Conformal correct?** Train-only calibration protocol yes; coverage unverified on new data.  
12. **Est. training time?** ~0.5–3 h core trees; full suite several hours CPU.  
13. **Exact fixes?** Rebuild `model_table`; fix 4 station matches; then train.  
14. **Eventual train commands (do not run now):**

```bash
# After PHASE 0 data rebuild:
python run_pipeline.py --stage preprocess --stage features
python run_pipeline.py --stage train --stage evaluate
# optional:
python run_pipeline.py --stage ablation --stage walk_forward
```

Or end-to-end (will train — only when authorized):

```bash
python run_pipeline.py --skip-tune
```

---

*Audit only. No models were trained or retrained.*
