# ERA5 production-readiness audit

**Date:** 2026-09-13  
**Scope:** Multi-year ERA5 archive integration (`data/raw/era5_Data` → `data/processed/era5`)  
**Action:** Audit only — **no production retrain** performed.

Artifacts: `reports/era5_readiness/coverage_by_year.csv`, `coverage_by_month.csv`, `coverage_summary.json`.

---

## 1. Why overlap is only 834,444 / 2,272,284 (36.72%)

Pollution (`hourly_station.parquet`) is continuous **2019-01-01 → 2026-01-01 IST**.  
ERA5 on disk is **not** continuous over that window. Raw folders are:

| Archive folder | Months present |
|----------------|----------------|
| `ERA5_2017/` | 2017-01 … 2017-12 |
| `era5_ncr_2023/` | 2023-01 … 2023-12 |
| `era5_ncr_2024/` | 2024-01 … 2024-12 |
| `era5_ncr_2025/` | **2025-07 … 2025-12 only** |

So most pollution years have **zero** ERA5 files. Overlap concentrates in **2023, 2024, and 2025-H2**.

### Year-by-year coverage

| year | pollution_rows | era5_rows | overlap_rows | coverage_% |
|------|----------------|-----------|--------------|------------|
| 2017 | 0 | 332,690 | 0 | — |
| 2018 | 0 | 190* | 0 | — |
| 2019 | 280,676 | 0 | 0 | 0.00 |
| 2020 | 326,105 | 0 | 0 | 0.00 |
| 2021 | 332,880 | 0 | 0 | 0.00 |
| 2022 | 332,880 | 0 | 0 | 0.00 |
| 2023 | 332,880 | 332,690 | 332,690 | **99.94** |
| 2024 | 333,792 | 333,792 | 333,792 | **100.00** |
| 2025 | 332,849 | 167,808 | 167,777 | **50.41** |
| 2026 | 222 | 190* | 185 | 83.33* |

\* Small non-zero ERA5 row counts in 2018 / 2025-01 / 2026-01 are **timezone edge spill** (UTC hour → IST calendar month), not full months of data.

Month-level CSV: `reports/era5_readiness/coverage_by_month.csv`.

---

## 2. Missing ERA5 periods (pollution start → 2025-12)

**Full missing month ranges (no usable ERA5 for pollution stations):**

1. **2019-01 → 2022-12** (48 months)  
2. **2025-02 → 2025-06** (5 months)

**Effectively missing (spill only):** **2025-01** (0.67% coverage).

**Present with pollution:** 2023-01…2024-12, 2025-07…2025-12 (plus tiny 2026-01 edge).

---

## 3. Does training require ERA5 on every historical row?

**No.** The pipeline already supports partial meteorological coverage:

- Primary weather = yearly Open-Meteo interim (separate from ERA5).
- ERA5 joins as **optional** `era5_*` columns (`add_era5_archive_features`); uncovered rows get `era5_archive_coverage_flag=0` / NaNs — not fabricated.
- Current **production** `feature_columns.json` lists **no** `era5_*` features; live LightGBM does not require ERA5 today.

Intentional reduced ERA5-supported period is therefore OK for experiments; a production retrain that **requires** `era5_*` must either (a) train only on covered rows/years, or (b) treat ERA5 as optional with native-NaN learners and clear serve-time policy.

---

## 4–8. Forecast / inference vs ERA5 ending 2025-12-31

| Question | Finding |
|----------|---------|
| App intent | **C — both**: chronological backtesting/evaluation **and** real future 1–72h AQI via API/UI |
| Primary future meteorology | Open-Meteo **`current_forecast`** into schema columns (`temperature`, `wind_speed`, …) at **t+h** |
| ERA5 role | **`era5_historical_reanalysis` as-of origin t only** — never a future reanalysis |
| Horizon alignment | `weather.training_alignment: target_horizon` shifts **primary** weather to t+h; **`era5_*` is hard-excluded** from that shift (leakage guard in `weather_horizon.py`) |
| If model lists `era5_*` but origin has no coverage | **`Era5OperationalUnavailable`** — explicit failure; **no** zero/mean/ffill of ERA5 (`src/era5/modes.py` + `forecast._predict_frame`) |
| Integration point for future met | `src.weather_modes.apply_forecast_weather_to_features` |

**Implication:** A model trained with required `era5_*` features **cannot** safely serve live forecasts when the origin timestamp is outside the ERA5 archive (e.g. after late 2025 / early 2026 gaps), unless origin still has reanalysis coverage. Future hours must not be filled with ERA5; they already use Open-Meteo for primary columns.

---

## 9. d2m / relative humidity

- Archive variables: `t2m,u10,v10,sp,tcc,blh,tp,ssrd` — **`d2m` absent**.
- `era5_relative_humidity` / `era5_dewpoint_temperature_c` remain **NaN** (100% missing in QC).
- No Magnus RH without dewpoint; no substitution from Open-Meteo into `era5_*` RH. Primary schema still has Open-Meteo `humidity` separately.

---

## 10. Leakage audit (forecast at t for t+1 / t+6 / t+24)

| Check | Status |
|-------|--------|
| Causal ERA5 lags (`shift(h)`) | OK — past only |
| Causal precip rolling sum | OK — backward window includes t, not t+1 |
| `stagnation_proxy` | OK — uses contemporaneous wind/BLH at row time (as-of t after join) |
| Train/valid/test | OK — `chronological_split` (no shuffle) |
| ERA5 shifted to t+h in training | **Blocked** — not in `HORIZON_WEATHER_COLUMNS`; runtime guard rejects `era5_*` |
| Serve: future ERA5 invented | **Blocked** — not injected; missing origin ERA5 raises |
| Serve: primary weather at t+h | Open-Meteo forecast (protocol match for primary cols) |

**Caveat:** Lightweight ablation MAE (42.49 → 41.47) used HistGradientBoosting on a 150k-row subsample — **not** production LightGBM skill. Do not cite as production improvement.

---

## 11. Production-readiness verdict

| Gate | Ready? |
|------|--------|
| Archive extract / station map / Parquet | Yes |
| Docs + coverage audit | Yes |
| d2m/RH honesty | Yes |
| Leakage guards for ERA5 | Yes (after this audit’s code guards) |
| Full-history ERA5 for all pollution rows | **No** — large gaps |
| Operational path if production model **requires** `era5_*` | **Not ready** without covered origins or a defined optional-ERA5 policy |
| Current production models (no `era5_*`) | Unaffected; continue using Open-Meteo forecast path |

### Is it safe to run full production retraining **now**?

**No — not yet**, if the retrain would add `era5_*` as required production features.

Safe only after one of these policies is chosen and implemented in training config:

1. **Covered-period train:** restrict FE/train rows to ERA5-covered months (≈2023–2024 + 2025-H2), accept shorter history; **or**
2. **Optional ERA5:** keep `era5_*` nullable, LightGBM-only NaN handling, serve with explicit `Era5OperationalUnavailable` when origin uncovered; **or**
3. **Fill archive gaps** with additional NetCDF months under `data/raw/era5_Data/` (2019–2022, 2025-01–06), rebuild features, re-audit coverage.

Also resolve train/serve weather protocol: production registry still notes historical-observation training history; `target_horizon` + Open-Meteo serve is the intended primary-weather path — retrain should document that `era5_*` stays origin-as-of-t.

Until then: keep using current production LightGBM **without** ERA5; use ERA5 for offline ablation / SIH demos only.

---

## Commands to reproduce this audit

```bash
cd AQI_Forecasting
python scripts/audit_era5_coverage.py
# outputs under reports/era5_readiness/
```
