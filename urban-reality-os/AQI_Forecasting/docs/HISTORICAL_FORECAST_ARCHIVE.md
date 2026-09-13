# Historical / Forecast-Vintage Weather Archive

## Purpose

Support **train/serve weather parity** for horizon models (especially h12):

| Role | Correct source |
|------|----------------|
| Pollution | ≤ origin `t` |
| Observed weather | ≤ `t` |
| ERA5 | origin `t` only |
| Future weather W(t+h) | **forecast issued/available at `t` for target `t+h`** |

**Forbidden for final models:** using **observed weather at t+12** as a proxy for forecast weather from t→t+12.

This archive does **not** retrain or promote models. Production LightGBM stays on the existing observed→t+h proxy until an explicit, approved migration.

---

## Architecture

```
config/historical_forecast_archive.yaml
src/weather_forecast_archive/
  schema.py      # UTC timestamps, lead_hours invariants
  store.py       # idempotent parquet merge
  collect.py     # going_forward planner + collector
  coverage.py    # coverage / integrity report
  contract.py    # h12 vintage contract helpers
  join_experimental.py  # gated join (default OFF)
  compare.py     # forecast vs observed when pairs exist
scripts/collect_historical_forecasts.py
scripts/validate_forecast_vintage_archive.py
```

Main archive path:

`data/processed/weather/forecast_vintage_hourly.parquet`

---

## Schema (UTC)

| Column | Meaning |
|--------|---------|
| `station_id` | CPCB station |
| `forecast_origin` | Issuance / as-of time (**UTC**, hour floor) |
| `target_timestamp` | Valid time of forecast hour (**UTC**) |
| `lead_hours` | `(target − origin)` in hours |
| weather vars | temperature, humidity, wind_*, pressure, precip, cloud, … (m/s winds) |
| `forecast_provider` / `forecast_source` | e.g. open_meteo / current_forecast |
| `vintage_quality` | `genuine_as_of_collection` \| `approximate_day_lead` \| … |
| `schema_version` | `1.1.0` |
| `retrieved_at` | Collection UTC ISO |

**Invariant:** `forecast_origin <= target_timestamp` and  
`lead_hours ≈ (target_timestamp − forecast_origin)`.

For h12 training rows eventually:

```
forecast_origin = t
lead_hours = 12
target_timestamp = t + 12h
```

---

## Provider capabilities / limitations

| Mode | Genuine `forecast_origin`? | Exact lead=12? | Historical backfill? |
|------|----------------------------|----------------|----------------------|
| **going_forward** (live current_forecast snapshot) | **Yes** | **Yes** | **No** — only accumulates forward |
| Open-Meteo Previous Runs (`previous_dayN`) | Approximate (day) | **No** (≈24h·N) | Partial (~2024+) |
| Open-Meteo Historical Forecast API | **No** (issuance not exposed) | **No** | Valid-time only — **refused** for main archive vintages |

**Do not claim** Open-Meteo can reconstruct arbitrary historical run vintages for exact h12.  
**Do not label** going-forward-only data as a multi-year historical backfill.

---

## Dry-run (safe)

```bash
python scripts/collect_historical_forecasts.py --dry-run --pilot
```

- **ZERO** network calls  
- Prints stations, planned API calls, expected rows, output path, storage estimate  

Capabilities:

```bash
python scripts/collect_historical_forecasts.py --capabilities
```

---

## Pilot collection (explicit execute)

```bash
python scripts/collect_historical_forecasts.py --execute --pilot --forecast-days 4
```

- Uses configured pilot stations (DEL_AV, DEL_RKP, GUR_NISE, NOIDA_62, FAR_11, GZB_LON)  
- ~6 API calls (one current_forecast per station)  
- Stores all leads 0…(forecast_days×24−1), including **lead_hours=12**  
- Idempotent merge into `forecast_vintage_hourly.parquet`

Validate:

```bash
python scripts/validate_forecast_vintage_archive.py
```

---

## Going-forward strategy (recommended)

1. Run `--execute --pilot` periodically (external scheduler — not implemented here).  
2. Each run stamps `forecast_origin = UTC hour floor(now)`.  
3. Archive grows with **genuine** as-of forecasts.  
4. After months of coverage overlapping pollution, retrain **experimental** h12 with  
   `weather.experimental_use_forecast_vintage: true` (still not production).  
5. Only then consider promotion under existing gates.

---

## Experimental training join (off by default)

`config/config.yaml`:

```yaml
weather:
  experimental_use_forecast_vintage: false
```

When true, `apply_forecast_vintage_weather()` can replace W_future columns from the archive for `lead_hours=12`.  
**Production feature pipeline does not call this unless you wire it later behind the flag.**

---

## Why observed t+12 must never be the final W_future

Training on observed weather at t+12 gives near-oracle meteorology unavailable at origin t.  
Serving uses Open-Meteo forecasts → distribution shift (already seen for wind/pressure).  
The vintage archive exists so future h12 models can train on the **same type** of information used at serve time.
