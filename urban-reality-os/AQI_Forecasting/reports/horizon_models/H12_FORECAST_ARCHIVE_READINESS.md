# H12 Forecast Archive Readiness

**Date:** 2026-09-14  
**h12 promotion:** **NOT READY**  
**Production modified:** **NO**

---

## Status

| Item | Status |
|------|--------|
| Forecast-vintage schema + store | Ready |
| Dry-run collector (0 network) | Ready |
| Going-forward pilot execute path | Ready (opt-in `--execute`) |
| Genuine multi-year historical h12 backfill | **Not possible** via current Open-Meteo APIs (issuance not recoverable for lead=12) |
| Archive populated | Empty until first `--execute --pilot` |
| h12 retrain on vintage weather | **Not done** (by design) |
| Production LightGBM | Untouched |

Decision remains: **h12 = PROMISING BUT NEEDS MORE VALIDATION**.

---

## Provider verdict

1. **Genuine historical forecast backfill for exact lead_hours=12:** **NO**  
   - Historical Forecast API: valid-time series, no reliable `forecast_origin`  
   - Previous Runs: day-level leads (~24h), not h12  

2. **Going-forward collection:** **YES**  
   - Capture live `current_forecast` at collection time with UTC `forecast_origin`  
   - Store each hour with computed `lead_hours`  
   - This builds a real as-of archive for **future** retrain/eval  

---

## Exact next step before h12 promotion

1. Run pilot (when network allowed):  
   `python scripts/collect_historical_forecasts.py --execute --pilot --forecast-days 4`
2. Schedule recurring going-forward collections until coverage is long enough for a fair test window.
3. Re-score / retrain **experimental** h12 using vintage W_future only (`experimental_use_forecast_vintage`).
4. Compare vs production on that forecast-like set.
5. Only then consider:  
   `python scripts/promote_horizon_candidate.py --horizon 12 --i-approve-promote --dry-run`

Until step 3–4 succeed, **do not promote h12**.

---

## Commands

```bash
# Safe plan
python scripts/collect_historical_forecasts.py --dry-run --pilot

# Capabilities (no network)
python scripts/collect_historical_forecasts.py --capabilities

# Opt-in pilot (network)
python scripts/collect_historical_forecasts.py --execute --pilot --forecast-days 4

# Coverage + obs comparison (pairs only if archive nonempty)
python scripts/validate_forecast_vintage_archive.py
```

See also: `docs/HISTORICAL_FORECAST_ARCHIVE.md`, prior `H12_FORECAST_PARITY_AUDIT.md`.
