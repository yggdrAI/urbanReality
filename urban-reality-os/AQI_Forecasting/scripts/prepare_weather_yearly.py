"""Inventory + normalize yearly weather CSVs into data/interim/weather/.

Does NOT modify data/raw/weather/*.csv.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import pandas as pd

from src.weather_ingest import (
    EXPECTED_RAW_COLUMNS,
    GREATER_NOIDA_FALLBACK_NOTE,
    GREATER_NOIDA_WEATHER_FALLBACK,
    NO_IMPUTE_COLUMNS,
    RAW_TO_FEATURE,
    VALID_RANGES,
    WEATHER_GRID_LOCATION_IDS,
    inventory_weather_file,
    interim_weather_dir,
    normalize_weather_year,
    raw_weather_dir,
)

REPORTS = ROOT / "reports"
DOCS = ROOT / "docs"


def main() -> None:
    raw_dir = raw_weather_dir()
    interim = interim_weather_dir()
    interim.mkdir(parents=True, exist_ok=True)
    REPORTS.mkdir(parents=True, exist_ok=True)
    DOCS.mkdir(parents=True, exist_ok=True)

    files = sorted(raw_dir.glob("weather_*.csv"))
    if not files:
        raise SystemExit(f"No weather_*.csv under {raw_dir}")

    inventories = []
    schema_by_year: dict[int, list[str]] = {}

    for path in files:
        print(f"Inspecting {path.name} ...")
        inv = inventory_weather_file(path)
        inventories.append(inv)
        schema_by_year[int(inv["year"])] = inv["columns"]

        df = pd.read_csv(path, low_memory=False)
        norm = normalize_weather_year(df, source_file=path.name, year=int(inv["year"]))
        out_path = interim / f"weather_ncr_{inv['year']}.parquet"
        norm.to_parquet(out_path, index=False)
        inv["interim_parquet"] = str(out_path)
        inv["interim_rows"] = int(len(norm))
        inv["duplicates_removed"] = int(getattr(norm, "attrs", {}).get("duplicates_removed", 0))
        # attrs may not survive; recompute
        before = len(df)
        after = len(norm)
        # normalize already dropped dups; report unique count vs raw
        print(f"  raw={inv['rows']:,} interim={len(norm):,} -> {out_path.name}")

    # Schema diffs across years
    base_cols = set(EXPECTED_RAW_COLUMNS)
    schema_diffs = []
    ref = None
    for year in sorted(schema_by_year):
        cols = schema_by_year[year]
        if ref is None:
            ref = cols
            schema_diffs.append({"year": year, "diff_vs_first": "reference", "columns": cols})
        else:
            schema_diffs.append(
                {
                    "year": year,
                    "added": sorted(set(cols) - set(ref)),
                    "removed": sorted(set(ref) - set(cols)),
                    "same_as_2016": cols == ref,
                }
            )

    payload = {
        "n_files": len(inventories),
        "years": [i["year"] for i in inventories],
        "timezone": "UTC raw → timestamp_utc; Asia/Kolkata for CAAQMS joins",
        "column_map": RAW_TO_FEATURE,
        "no_impute": list(NO_IMPUTE_COLUMNS),
        "valid_ranges": {k: list(v) for k, v in VALID_RANGES.items()},
        "weather_grids": list(WEATHER_GRID_LOCATION_IDS),
        "greater_noida_fallback": GREATER_NOIDA_WEATHER_FALLBACK,
        "greater_noida_note": GREATER_NOIDA_FALLBACK_NOTE,
        "weather_kind": "historical_observation (reanalysis/archive assumed)",
        "schema_diffs": schema_diffs,
        "files": inventories,
        "raw_untouched": True,
    }
    (REPORTS / "weather_yearly_inventory.json").write_text(
        json.dumps(payload, indent=2, default=str), encoding="utf-8"
    )
    pd.DataFrame(
        [
            {
                "filename": i["filename"],
                "year": i["year"],
                "file_size_mb": i["file_size_mb"],
                "rows": i["rows"],
                "n_columns": i["n_columns"],
                "cities": "|".join(i["cities"]),
                "date_start_utc": i["date_start_utc"],
                "date_end_utc": i["date_end_utc"],
                "expected_hourly_rows": i["expected_hourly_rows"],
                "unique_city_hour_rows": i["unique_city_hour_rows"],
                "duplicate_timestamp_rate": i["duplicate_timestamp_rate"],
                "year_complete": i["year_complete"],
                "partial_reason": i["partial_reason"],
                "interim_rows": i.get("interim_rows"),
            }
            for i in inventories
        ]
    ).to_csv(REPORTS / "weather_yearly_inventory.csv", index=False)

    _write_validation_report(payload)
    _write_schema_proposal()
    print(f"Wrote docs/WEATHER_DATA_VALIDATION_REPORT.md and {len(files)} interim parquet(s)")


def _write_validation_report(payload: dict) -> None:
    lines: list[str] = []
    lines += [
        "# Weather data validation report",
        "",
        "**Scope:** Yearly historical weather CSVs in `data/raw/weather/` (2016–2026).",
        "**Raw files:** not overwritten, edited, renamed, deleted, or manually filled.",
        "**Derived outputs:** `data/interim/weather/weather_ncr_YYYY.parquet` only.",
        "",
        "## Kind / mode",
        "",
        "Treated as **historical observation** (archive / reanalysis-style hourly fields). "
        "No metadata in the files proves these are archived forecast runs. "
        "**Do not** use future observed/reanalysis weather as if it were a forecast available "
        "at prediction time (`weather_input_mode=historical_observation`).",
        "",
        "## Timezone",
        "",
        "| Step | Method |",
        "| --- | --- |",
        "| Raw `date` | UTC (`+00:00` in source strings) |",
        "| `timestamp_utc` | `pd.to_datetime(date, utc=True)` |",
        "| `timestamp` (join key) | `timestamp_utc.tz_convert('Asia/Kolkata')` for CAAQMS hourly joins |",
        "",
        "## Column map (raw → feature)",
        "",
        "| Raw | Feature | Units |",
        "| --- | --- | --- |",
        "| `temperature_2m` | `temperature` | °C |",
        "| `relative_humidity_2m` | `humidity` | % |",
        "| `dew_point_2m` | `dew_point` | °C |",
        "| `precipitation` | `precipitation` | mm/hour |",
        "| `surface_pressure` | `surface_pressure` (+ alias `pressure`) | hPa |",
        "| `cloud_cover` | `cloud_cover` | % |",
        "| `visibility` | `visibility` | m (often missing — **not imputed**) |",
        "| `wind_speed_10m` | `wind_speed` | m/s |",
        "| `wind_direction_10m` | `wind_direction` | degrees |",
        "| `wind_gusts_10m` | `wind_gusts` | m/s |",
        "| `boundary_layer_height` | `pbl_height` | metres (**not imputed** if missing) |",
        "| `wind_*_925hPa` / `850hPa` | same names | m/s / degrees (**not imputed**) |",
        "",
        "Availability flags: `visibility_available`, `pbl_height_available`, "
        "`wind_speed_925hPa_available`, `wind_direction_925hPa_available`, "
        "`wind_speed_850hPa_available`, `wind_direction_850hPa_available`.",
        "",
        "## Valid ranges (flag only — values not clipped)",
        "",
        "| Feature | Min | Max |",
        "| --- | ---: | ---: |",
    ]
    for k, (lo, hi) in VALID_RANGES.items():
        lines.append(f"| `{k}` | {lo} | {hi} |")

    lines += [
        "",
        "## City / station weather grids",
        "",
        f"Raw files contain **five** cities: {', '.join(payload['weather_grids'])}.",
        "",
        "### Greater Noida (explicit)",
        "",
        GREATER_NOIDA_FALLBACK_NOTE,
        "",
        f"Fallback location_id: **`{GREATER_NOIDA_WEATHER_FALLBACK}`**.",
        "",
        "## Schema differences between years",
        "",
    ]
    diffs = payload["schema_diffs"]
    all_same = all(d.get("same_as_2016", True) or d.get("diff_vs_first") == "reference" for d in diffs)
    if all_same:
        lines.append(
            "All years share the same column schema as 2016 "
            f"({len(EXPECTED_RAW_COLUMNS)} expected columns). No year-to-year schema drift detected."
        )
    else:
        lines.append("| Year | Added | Removed | Same as 2016? |")
        lines.append("| --- | --- | --- | --- |")
        for d in diffs:
            if d.get("diff_vs_first") == "reference":
                lines.append(f"| {d['year']} | — | — | reference |")
            else:
                lines.append(
                    f"| {d['year']} | {d.get('added') or '—'} | {d.get('removed') or '—'} | {d.get('same_as_2016')} |"
                )

    lines += ["", "## Per-file summary", ""]
    for inv in payload["files"]:
        lines += [
            f"### `{inv['filename']}`",
            "",
            f"- **Rows:** {inv['rows']:,} | **Columns:** {inv['n_columns']} | **Size:** {inv['file_size_mb']} MB",
            f"- **Cities:** {', '.join(inv['cities'])}",
            f"- **Coordinates:**",
        ]
        for city, c in (inv.get("coordinates_by_city") or {}).items():
            lines.append(f"  - {city}: lat={c['latitude']}, lon={c['longitude']}")
        lines += [
            f"- **Date start (UTC):** {inv['date_start_utc']}",
            f"- **Date end (UTC):** {inv['date_end_utc']}",
            f"- **Expected hourly rows** (cities × hours in year): {inv['expected_hourly_rows']:,}",
            f"- **Unique city-hour rows:** {inv['unique_city_hour_rows']:,}",
            f"- **Duplicate (city, date) rate:** {inv['duplicate_timestamp_rate']}",
            f"- **Timezone:** {inv['timezone_raw']}",
            f"- **Conversion:** {inv['conversion_method']}",
            f"- **Year complete:** {inv['year_complete']}"
            + (f" — {inv['partial_reason']}" if inv.get("partial_reason") else ""),
            f"- **Interim:** `{Path(inv.get('interim_parquet','')).name}` ({inv.get('interim_rows'):,} rows)",
            "",
            "**Missingness (fraction NaN):**",
            "",
            "| Variable | Missing rate |",
            "| --- | ---: |",
        ]
        for col, rate in sorted((inv.get("missingness") or {}).items()):
            lines.append(f"| `{col}` | {rate:.4f} |")
        lines += ["", "**Observed min/max vs valid ranges:**", ""]
        lines.append("| Feature | min | max | out-of-range rate | valid range |")
        lines.append("| --- | ---: | ---: | ---: | --- |")
        for feat, info in (inv.get("range_summary") or {}).items():
            lines.append(
                f"| `{feat}` | {info.get('min')} | {info.get('max')} | "
                f"{info.get('out_of_range_rate')} | {info.get('valid_range')} |"
            )
        lines.append("")

    lines += [
        "## Artifacts",
        "",
        "| Path | Role |",
        "| --- | --- |",
        "| `data/raw/weather/weather_YYYY.csv` | Raw (immutable) |",
        "| `data/interim/weather/weather_ncr_YYYY.parquet` | Normalized |",
        "| `reports/weather_yearly_inventory.csv` / `.json` | Machine-readable inventory |",
        "| `docs/WEATHER_SCHEMA_PROPOSAL.md` | Proposed training-schema update |",
        "",
        "## Rebuild",
        "",
        "```bash",
        "python scripts/prepare_weather_yearly.py",
        "```",
        "",
    ]
    (DOCS / "WEATHER_DATA_VALIDATION_REPORT.md").write_text("\n".join(lines), encoding="utf-8")


def _write_schema_proposal() -> None:
    text = """# Proposed weather schema update

**Status:** proposal only — not applied to production feature tables / models yet.  
**Do not train** until this proposal is reviewed and a deliberate rebuild is requested.

## Goal

Use yearly files under `data/raw/weather/` (normalized to `data/interim/weather/weather_ncr_YYYY.parquet`)
as the primary **historical_observation** meteorology for station-hour joins, replacing reliance on
`open_meteo_ncr.parquet` when the yearly archive is present.

## Join key

| Pollution | Weather |
| --- | --- |
| `station_id` → `location_id` via `config/locations.yaml` | `location_id` + `timestamp` (Asia/Kolkata, hour floor) |
| Greater Noida stations | **Fallback** `location_id=noida` with `weather_grid_fallback=noida` |

## Feature columns to prefer from interim weather

Core (already in training schema):

- `temperature`, `humidity`, `dew_point`, `precipitation`
- `pressure` / `surface_pressure`, `cloud_cover`, `visibility`
- `wind_speed`, `wind_direction`, `wind_gusts`
- `pbl_height` (from `boundary_layer_height`)

New optional columns (ablation / Model B+ only after availability audit):

- `is_day`, `sunshine_duration`
- `wind_speed_925hPa`, `wind_direction_925hPa`
- `wind_speed_850hPa`, `wind_direction_850hPa`

## Missingness policy

| Variable | Policy |
| --- | --- |
| visibility | **No impute**; keep `visibility_available` |
| PBL | **No impute**; keep `pbl_height_available` |
| 850/925 hPa winds | **No impute**; keep `*_available` flags |
| Core surface fields | Prefer left-join; limited pollutant-style interp only if explicitly configured later |

## Mode labelling

Every interim row carries:

- `weather_input_mode = historical_observation`
- `weather_kind = historical_observation_reanalysis_or_archive`

Training must **not** treat these fields as `historical_forecast` or `current_forecast`.
Inference continues to inject Open-Meteo **current_forecast** into contemporaneous columns
(`src/weather_modes.py`).

## Preprocessing change (proposed)

1. Prefer `load_interim_weather()` when interim parquets exist.
2. Map `greater_noida` → Noida grid via `weather_location_for_station_location()`.
3. Merge on `[weather_location_id, timestamp]`; persist `weather_source=yearly_csv_interim`.
4. Keep bundled pollution-file meteorology as fallback columns only.

## Tests already added

See `tests/test_weather_yearly.py` (UTC→IST, leap 2024, duplicates, city mapping, ranges, no future leakage).

## Out of scope until approved

- Retrain / ablation / conformal refresh
- Writing into `data/processed/hourly_station.parquet`
- Deleting or altering `data/raw/weather/*`
"""
    (DOCS / "WEATHER_SCHEMA_PROPOSAL.md").write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
