# H12 Forecast Parity Audit

**Date:** 2026-09-14  
**Decision:** **B — PROMISING BUT NEEDS MORE VALIDATION**  
**Promote h12?** **NO**  
**Production modified?** **NO**

Machine-readable companion: `reports/horizon_models/H12_FORECAST_PARITY_AUDIT.json`

---

## 1. Current h12 feature list

| Item | Value |
|------|--------|
| Artifact | `models/trained/horizon_candidates/h12/candidate_h12.joblib` |
| Feature count | **266** |
| Recipe | P + T + W_future_12 + S_selected (**no ERA5**) |
| Prior fair-test gain vs production | MAE **+7.4%**, RMSE **+6.1%** (observed→t+12 weather proxy) |

Full ordered list: `models/trained/horizon_candidates/h12/feature_columns.json`  
Also embedded in `H12_FORECAST_PARITY_AUDIT.json` → `feature_list`.

---

## 2. Weather source audit (on-disk)

### HISTORICAL FORECAST DATA GAP

`data/processed/weather/historical_forecast_hourly.parquet` **does not exist**.

| Source | Path | Type | Usable for true h12 forecast-like validation? |
|--------|------|------|-----------------------------------------------|
| Expected HF archive | `data/processed/weather/historical_forecast_hourly.parquet` | historical_forecast | **NO — missing** |
| Canonical weather | `data/processed/weather/weather_ncr_hourly.parquet` | observation (2016→2026) | **NO** — not as-of forecasts |
| Yearly CSV / interim | `data/raw/weather/weather_YYYY.csv`, `data/interim/weather/` | observation | **NO** |
| Open-Meteo archive extract | `data/raw/weather/open_meteo_ncr.parquet` | observation (→2019) | **NO** |
| Live forecast SQLite | `data/cache/api_cache.sqlite` (`open_meteo_forecast`) | current_forecast cache (~days) | **NO** for historical parity (useful for serve distribution snapshot only) |
| ERA5 station hourly | `data/processed/era5/station_hourly.parquet` | reanalysis | **NO** as future weather; h12 candidate does not use ERA5 |
| API probe report | `reports/forecast_aware_weather_status.json` | status only | APIs AVAILABLE for modern windows; **no persisted archive** |

**Fields absent on all weather parquets:** `forecast_origin`, `lead_hours`.

**Code can fetch** Previous Runs / Historical Forecast (`src/weather_historical_forecast.py`) but nothing has been materialized into a training archive.

**No large external downloads were performed for this audit.**

---

## 3. Train / serve semantics

| Stage | What happens for h12 weather columns |
|-------|--------------------------------------|
| **Training (current)** | `weather.training_alignment=target_horizon` shifts **observed** weather from **t+12** onto the origin row (`align_frame_weather_to_horizon`) |
| **Serving (production path)** | `apply_forecast_weather_to_features` injects **Open-Meteo `current_forecast`** at target hour **t+12** |
| **Label** | Train = `observed_at_target_as_forecast_proxy`; Serve = `current_forecast` |

This is a **type mismatch**, not pollution leakage. It can make offline gains **optimistic** if the model relies on near-perfect weather knowledge at t+12.

### Weather features used by h12 (summary)

Audit flagged **69** weather-related features:

- **21 contemporaneous / derived weather columns** treated as **W_future** under the proxy (high train/serve type risk):  
  e.g. `temperature`, `humidity`, `dew_point`, `precipitation`, `pressure`, `surface_pressure`, `cloud_cover`, `visibility`, `wind_speed`, `wind_direction`, `wind_gusts`, `pbl_height`, `is_day`, `sunshine_duration`, level winds, `wind_sin`/`wind_cos`, `heat_index`, …
- **Weather lags/rolls** (e.g. `temperature_lag_*`, `wind_speed_roll_*`): **origin-time history** — causal; lower risk.
- Full per-feature table: JSON `weather_features[]` (`source`, `timestamp`, `training_semantics`, `serving_semantics`).

---

## 4. Historical forecast availability

| Question | Answer |
|----------|--------|
| On-disk historical forecast archive? | **NO** |
| Can we run forecast-like h12 validation now? | **NO** without fabricating or bulk-downloading |
| Can we build it going forward? | **YES** — APIs probed AVAILABLE; schema + collector scaffold added |

---

## 5. Leakage audit (non-weather)

| Check | Result |
|-------|--------|
| Leakage suite (`run_leakage_suite`, h12) | **PASS** (`all_passed: true`) |
| `target_*` in feature list | **None** |
| ERA5 in h12 features | **None** (by design) |
| Target = AQI at t+12 | Verified via shift spot-check |
| ERA5 never in horizon-weather shift list | Guard present |

**Conclusion:** No evidence of future **pollution/AQI/ERA5** leakage. The remaining issue is **weather train/serve type parity**.

---

## 6. Distribution-shift analysis

### 6a. Origin observed (t) vs train proxy observed (t+12)

Sample from fair table (n≈80k). Means are similar year-round; correlation shows how much “new” information the proxy adds:

| Variable | Corr(origin, proxy t+12) | Mean Δ (proxy − origin) |
|----------|--------------------------|-------------------------|
| temperature | 0.69 | ≈ 0 |
| pressure | 0.82 | ≈ 0 |
| humidity | 0.47 | ≈ 0 |
| cloud_cover | 0.24 | ≈ 0 |
| wind_speed | **0.11** | ≈ 0 |
| precipitation | **0.03** | ≈ 0 |

**Interpretation:** For wind and precip, t+12 observed is only weakly related to origin-time weather — so the model can learn from **near-oracle future weather** that a real forecast will not match.

### 6b. Live Open-Meteo forecast cache (serve snapshot)

Parsed **40** cached `open_meteo_forecast` payloads → **1608** hourly rows (Sep 2026 window). Approximate lead-12 step means:

| Variable | Train fair-table mean (mixed seasons) | Live forecast all-hours mean | Live ~lead-12 mean |
|----------|----------------------------------------|------------------------------|--------------------|
| temperature | ~24.3 °C | ~28.1 °C | ~31.9 °C |
| humidity | ~63% | ~83% | ~64% |
| wind_speed | **~9.1** | **~2.0** | **~2.8** |
| pressure | **~984** | **~1009** | ~1010 |
| precipitation | ~0.09 | ~0.10 | ~0.14 |
| cloud_cover | ~32 | ~55 | ~83 |

**Important:** Wind speed and pressure scales differ sharply between the training weather table and live Open-Meteo forecast cache. Even beyond “forecast error,” this suggests **possible unit/schema or source mismatch** between yearly/interim observations and live forecast injection — another reason the **7.4% offline gain may not survive serving**.

(This snapshot is short-horizon cache only; not a multi-year forecast archive.)

---

## 7. Forecast-like validation results

**Not run — HISTORICAL FORECAST DATA GAP.**

Would require as-of forecasts with `forecast_origin` and `lead_hours≈12`, joined without using observed W(t+12).

---

## 8. Recommendation

### Classification: **B — PROMISING BUT NEEDS MORE VALIDATION**

Reasons:
1. Offline gain is real on the fair observed-proxy split, but **weather train/serve types differ**.
2. Wind/precip proxies are weakly correlated with origin weather → high optimism risk.
3. Live forecast distributions (esp. wind/pressure) diverge from training weather stats.
4. No historical-forecast archive to confirm or refute the gain under serve-like weather.

**Do NOT promote h12.**  
**Do NOT change production.**

Keep candidate on disk for later re-evaluation after a real forecast archive exists.

---

## 9. Exact next action

1. **Collect** a proper historical-forecast archive (opt-in, small windows):
   - Schema: `config/historical_forecast_archive.yaml`
   - Dry-run plan: `python scripts/collect_historical_forecasts.py --dry-run`
   - Execute only with explicit bounds, e.g.  
     `python scripts/collect_historical_forecasts.py --execute --start YYYY-MM-DD --end YYYY-MM-DD --location delhi --max-days 7`  
   - Prefer **Previous Runs** with explicit lead mapping for strict `lead_hours=12` once wired.
2. Materialize `data/processed/weather/historical_forecast_hourly.parquet` with columns:
   `forecast_origin`, `target_timestamp`, `location_id`, `lead_hours`, weather fields…
3. Re-train or **re-score** h12 using W_future from that archive only (same stations/period as possible).
4. Re-compare vs production on that forecast-like test.
5. Only then revisit promotion (`scripts/promote_horizon_candidate.py --horizon 12 --i-approve-promote --dry-run`).

### Architecture already added (no auto-download)

- `config/historical_forecast_archive.yaml` — columns, invariants, rate limits  
- `scripts/collect_historical_forecasts.py` — **dry-run by default**  
- `reports/horizon_models/historical_forecast_collection_plan.json`

Invariant: `forecast_origin <= target_timestamp`; for h12 rows `target_timestamp ≈ forecast_origin + 12h`.

---

## STOP

- Production LightGBM untouched  
- h12 **not** promoted  
- No fabricated historical forecasts  
- No bulk API collection in this audit  
