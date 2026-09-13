# ERA5 Option 3 — complete missing archive (acquisition guide)

**Do not retrain production yet.**  
**Do not run a bulk CDS download unless you pass `--execute` intentionally.**

## Canonical format (from existing 2023/2024/2025 files)

See `reports/era5_readiness/canonical_format.json` after:

```bash
python scripts/audit_era5_canonical_format.py
```

Summary:

| Item | Value |
|------|--------|
| Container | CDS ZIP-wrapped `.nc` (instant + accum members) |
| Instant vars | `t2m,u10,v10,sp,tcc,blh` |
| Accum vars | `tp,ssrd` |
| Grid | lat 27–31, lon 74–80, **0.25°** |
| Time | `valid_time` UTC hourly |
| Path pattern | `data/raw/era5_Data/era5_ncr_{YYYY}/era5_ncr_{YYYY}_{MM}.nc` |
| d2m | **Not in canonical archive** — do not require for compatibility |

## Missing months (verified via `valid_time`, not filenames)

```bash
python scripts/report_era5_missing_months.py
```

Outputs: `reports/era5_readiness/missing_months.json`.

## Download only missing months

Config: `config/era5_acquisition.yaml`  
Credentials: `CDS_URL` + `CDS_KEY` in `.env` (never commit).

```bash
# Dry-run plan (default)
python scripts/download_missing_era5.py

# Download all missing (explicit)
python scripts/download_missing_era5.py --execute

# One month
python scripts/download_missing_era5.py --execute --year 2019 --month 1
```

Skips valid existing files; validates variables/time/space; writes `download_manifest.json`.

## After files are on disk

```bash
python scripts/validate_era5_archive_coverage.py
# expect ready_to_rebuild_features=true (exit 0)

python scripts/rebuild_era5_after_validation.py --also-training-table
python scripts/audit_era5_leakage.py
python scripts/check_era5_feature_compatibility.py
python scripts/prepare_era5_ablation.py
python scripts/evaluate_era5_ablation.py --horizons 1 6 24 --max-rows 0
```

Only then consider production retrain (separate explicit command).

## Production retrain command (DO NOT RUN until validation passes)

```bash
python run_pipeline.py --stage features --stage train --stage evaluate --skip-ablation
# or staged equivalents your team prefers
```

Gate: `reports/era5_readiness/validation_summary.json` → `"ready_to_rebuild_features": true`.
