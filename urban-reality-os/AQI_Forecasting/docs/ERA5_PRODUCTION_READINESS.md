# ERA5 production readiness (SIH)

**Date:** 2026-09-14  
**Verdict:** `DO_NOT_RETRAIN_PRODUCTION_YET`

## Policy

> 2019–2020 are intentionally excluded from the ERA5-enhanced experiment because
> ERA5 coverage is not required for those years in the current archive design.
> The historical pollution dataset remains available for the baseline and other
> non-ERA5 analyses. **Do not download 2019 or 2020 ERA5.**

## Experiment window

| Item | Value |
|------|-------|
| Start | 2021-01-01 |
| End | 2025-12-31 |
| Required core | 2021-01 … 2024-12 (must be complete) |
| Config SSOT | `config/era5_acquisition.yaml` → `era5_experiment` |
| Code SSOT | `src.era5.experiment` |

## Archive status (valid_time inspected)

| Year | Role | Months present |
|------|------|----------------|
| 2017 | Older archive | 01–12 |
| 2019 | Intentionally excluded | none required |
| 2020 | Intentionally excluded (files may exist on disk) | not used in experiment |
| 2021–2024 | Experiment core | 01–12 complete |
| 2025 | Experiment trailing | 07–12 present; **01–06 missing** (optional download) |

Variables: `t2m, u10, v10, sp, tcc, blh, tp, ssrd`. **`d2m` unavailable** — do not fabricate RH/dewpoint.

Grid: 27–31°N, 74–80°E @ 0.25°.

## Schema

Canonical names: `config/era5_feature_schema.yaml`.

Production still lists legacy `era5_pbl_height` / `era5_coverage_flag` (Nov-2024 optional PBL).
Aliases are documented; production `feature_columns.json` is **not** rewritten until
explicit retrain approval.

## Architecture

| Role | Source |
|------|--------|
| Origin-time meteorology | Historical ERA5 (`era5_*`) |
| Future meteorology (t+h) | Open-Meteo → primary weather columns |
| Missing origin ERA5 when required | `Era5OperationalUnavailable` |

## Gate checklist before production retrain

1. Archive validation (`ready_to_rebuild_features`)
2. Feature rebuild with frozen schema
3. Leakage audit PASS
4. Feature compatibility report reviewed
5. Fair A/B/C ablation on common 2021–2025 rows
6. Explicit human approval

Until then: **do not retrain production LightGBM.**
