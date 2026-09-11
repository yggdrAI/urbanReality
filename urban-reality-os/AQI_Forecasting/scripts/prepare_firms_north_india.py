"""One-shot FIRMS VIIRS inventory + North-India interim filter.

Does NOT modify files under data/raw/fires/. Writes only under data/interim/fires/
and reports/.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / "data" / "raw" / "fires"
INTERIM_DIR = ROOT / "data" / "interim" / "fires"
REPORTS_DIR = ROOT / "reports"

# Broad North India source region for Delhi-NCR AQI (includes upwind states).
BBOX = {"west": 72.0, "south": 24.5, "east": 82.0, "north": 34.0}
KEEP_COLS = [
    "latitude",
    "longitude",
    "acq_date",
    "acq_time",
    "timestamp_utc",
    "satellite",
    "instrument",
    "confidence",
    "frp",
    "bright_ti4",
    "bright_ti5",
    "daynight",
    "type",
    "version",
    "source_file",
]
YEAR_RE = re.compile(r"viirs-snpp_(\d{4})_India\.csv$", re.I)


def parse_timestamp_utc(acq_date: pd.Series, acq_time: pd.Series) -> pd.Series:
    """Parse FIRMS acq_date + zero-padded acq_time as UTC (not India local)."""
    dates = acq_date.astype(str).str.strip()
    times = (
        pd.to_numeric(acq_time, errors="coerce")
        .fillna(-1)
        .astype(int)
        .astype(str)
        .str.replace("-1", "0000", regex=False)
        .str.zfill(4)
    )
    # Invalid numeric times become 0000 after fill; mark truly missing separately upstream.
    stamp = dates + " " + times.str[:2] + ":" + times.str[2:4]
    return pd.to_datetime(stamp, utc=True, errors="coerce", format="%Y-%m-%d %H:%M")


def inventory_file(path: Path) -> dict[str, Any]:
    usecols = None
    # Stream in chunks for memory.
    chunks: list[pd.DataFrame] = []
    n_raw = 0
    conf_vals: dict[str, int] = {}
    versions: set[str] = set()
    satellites: set[str] = set()
    instruments: set[str] = set()
    columns: list[str] = []
    for chunk in pd.read_csv(path, chunksize=200_000, low_memory=False):
        if not columns:
            columns = list(chunk.columns)
        n_raw += len(chunk)
        chunks.append(chunk)
        if "confidence" in chunk.columns:
            for v, c in chunk["confidence"].astype(str).value_counts().items():
                conf_vals[str(v)] = conf_vals.get(str(v), 0) + int(c)
        if "version" in chunk.columns:
            versions.update(chunk["version"].dropna().astype(str).unique().tolist())
        if "satellite" in chunk.columns:
            satellites.update(chunk["satellite"].dropna().astype(str).unique().tolist())
        if "instrument" in chunk.columns:
            instruments.update(chunk["instrument"].dropna().astype(str).unique().tolist())

    if n_raw == 0:
        return {
            "filename": path.name,
            "row_count": 0,
            "date_start": None,
            "date_end": None,
            "columns": columns,
            "source_version": sorted(versions),
            "satellite": sorted(satellites),
            "instrument": sorted(instruments),
            "confidence_value_counts": conf_vals,
            "duplicate_rate": None,
            "missing_coordinates_rate": None,
            "missing_timestamp_rate": None,
            "notes": "empty or header-only file",
        }

    df = pd.concat(chunks, ignore_index=True)
    lat = pd.to_numeric(df.get("latitude"), errors="coerce")
    lon = pd.to_numeric(df.get("longitude"), errors="coerce")
    ts = parse_timestamp_utc(df["acq_date"], df["acq_time"]) if "acq_date" in df.columns else pd.Series(pd.NaT, index=df.index)

    # Duplicate rate on core identity columns present
    subset = [c for c in ["latitude", "longitude", "acq_date", "acq_time", "satellite"] if c in df.columns]
    if subset:
        dup_rate = float(df.duplicated(subset=subset).mean())
    else:
        dup_rate = float(df.duplicated().mean())

    miss_coord = float((lat.isna() | lon.isna()).mean())
    miss_ts = float(ts.isna().mean())

    return {
        "filename": path.name,
        "row_count": int(n_raw),
        "date_start": str(ts.min()) if ts.notna().any() else None,
        "date_end": str(ts.max()) if ts.notna().any() else None,
        "columns": columns,
        "source_version": sorted(versions),
        "satellite": sorted(satellites),
        "instrument": sorted(instruments),
        "confidence_value_counts": dict(sorted(conf_vals.items(), key=lambda x: -x[1])),
        "duplicate_rate": round(dup_rate, 6),
        "missing_coordinates_rate": round(miss_coord, 6),
        "missing_timestamp_rate": round(miss_ts, 6),
        "notes": "NASA FIRMS VIIRS-SNPP India annual extract; timestamps interpreted as UTC",
        "_df": df,  # internal for filtering pass
        "_ts": ts,
        "_lat": lat,
        "_lon": lon,
    }


def filter_year(inv: dict[str, Any], path: Path) -> dict[str, Any]:
    m = YEAR_RE.search(path.name)
    year = int(m.group(1)) if m else None
    df: pd.DataFrame = inv.pop("_df")
    ts: pd.Series = inv.pop("_ts")
    lat: pd.Series = inv.pop("_lat")
    lon: pd.Series = inv.pop("_lon")

    n_raw = len(df)
    valid_mask = lat.notna() & lon.notna() & ts.notna()
    # Also require coordinates in plausible Earth range
    valid_mask &= (lat >= -90) & (lat <= 90) & (lon >= -180) & (lon <= 180)
    n_valid = int(valid_mask.sum())
    excluded = {
        "missing_or_invalid_coords": int((lat.isna() | lon.isna() | (lat < -90) | (lat > 90) | (lon < -180) | (lon > 180)).sum()),
        "missing_or_invalid_timestamp": int(ts.isna().sum()),
        "invalid_both_or_either": int((~valid_mask).sum()),
    }

    west, south, east, north = BBOX["west"], BBOX["south"], BBOX["east"], BBOX["north"]
    region = valid_mask & (lon >= west) & (lon <= east) & (lat >= south) & (lat <= north)
    n_filtered = int(region.sum())

    out = pd.DataFrame(
        {
            "latitude": lat[region].astype(float).reset_index(drop=True),
            "longitude": lon[region].astype(float).reset_index(drop=True),
            "acq_date": df.loc[region, "acq_date"].astype(str).reset_index(drop=True)
            if "acq_date" in df.columns
            else None,
            "acq_time": df.loc[region, "acq_time"].reset_index(drop=True) if "acq_time" in df.columns else None,
            "timestamp_utc": pd.to_datetime(ts[region], utc=True).reset_index(drop=True),
            "satellite": df.loc[region, "satellite"].astype(str).reset_index(drop=True)
            if "satellite" in df.columns
            else "N",
            "instrument": df.loc[region, "instrument"].astype(str).reset_index(drop=True)
            if "instrument" in df.columns
            else "VIIRS",
            "confidence": df.loc[region, "confidence"].reset_index(drop=True) if "confidence" in df.columns else None,
            "frp": pd.to_numeric(df.loc[region, "frp"], errors="coerce").reset_index(drop=True)
            if "frp" in df.columns
            else 0.0,
            "bright_ti4": pd.to_numeric(df.loc[region, "bright_ti4"], errors="coerce").reset_index(drop=True)
            if "bright_ti4" in df.columns
            else np.nan,
            "bright_ti5": pd.to_numeric(df.loc[region, "bright_ti5"], errors="coerce").reset_index(drop=True)
            if "bright_ti5" in df.columns
            else np.nan,
            "daynight": df.loc[region, "daynight"].astype(str).reset_index(drop=True)
            if "daynight" in df.columns
            else None,
            "type": df.loc[region, "type"].reset_index(drop=True) if "type" in df.columns else None,
            "version": df.loc[region, "version"].astype(str).reset_index(drop=True)
            if "version" in df.columns
            else None,
            "source_file": path.name,
        }
    )
    # Preserve confidence/type without thresholding.
    out = out[KEEP_COLS]

    INTERIM_DIR.mkdir(parents=True, exist_ok=True)
    out_path = INTERIM_DIR / f"firms_north_india_{year}.parquet"
    out.to_parquet(out_path, index=False)

    status = "ok" if n_raw > 0 and n_filtered >= 0 else "failed"
    if n_raw == 0:
        status = "failed_empty"

    date_start = str(ts[valid_mask].min()) if n_valid else None
    date_end = str(ts[valid_mask].max()) if n_valid else None

    manifest_row = {
        "source_file": path.name,
        "year": year,
        "date_start_utc": date_start,
        "date_end_utc": date_end,
        "bbox_west": west,
        "bbox_south": south,
        "bbox_east": east,
        "bbox_north": north,
        "row_count_raw": n_raw,
        "row_count_valid": n_valid,
        "row_count_filtered": n_filtered,
        "download_status": status,
        "notes": (
            "FIRMS active-fire detections (VIIRS-SNPP). North-India bbox filter only; "
            "no confidence threshold applied. Not claimed as crop-residue burning."
        ),
    }
    return {
        "manifest_row": manifest_row,
        "excluded": excluded,
        "out_path": str(out_path),
        "confidence_in_filtered": out["confidence"].astype(str).value_counts().to_dict() if len(out) else {},
    }


def main() -> None:
    INTERIM_DIR.mkdir(parents=True, exist_ok=True)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    files = sorted(RAW_DIR.glob("viirs-snpp_*_India.csv"))
    if not files:
        raise SystemExit(f"No viirs-snpp_*_India.csv under {RAW_DIR}")

    inventory_rows: list[dict[str, Any]] = []
    manifest_rows: list[dict[str, Any]] = []
    validation: dict[str, Any] = {
        "bbox": BBOX,
        "confidence_threshold": None,
        "confidence_policy": "No detections dropped by confidence at interim filter.",
        "naming": "FIRMS active-fire detections (not confirmed crop-residue burning).",
        "timezone": "acq_date+acq_time parsed as UTC",
        "years": {},
        "raw_files_untouched": True,
    }

    for path in files:
        print(f"Processing {path.name} ...")
        inv = inventory_file(path)
        # Strip heavy objects for JSON inventory
        inv_public = {k: v for k, v in inv.items() if not k.startswith("_")}
        result = filter_year(inv, path)
        inv_public["excluded_row_counts"] = result["excluded"]
        inv_public["row_count_filtered_north_india"] = result["manifest_row"]["row_count_filtered"]
        inv_public["interim_parquet"] = result["out_path"]
        inventory_rows.append(inv_public)
        manifest_rows.append(result["manifest_row"])
        year = result["manifest_row"]["year"]
        validation["years"][str(year)] = {
            "source_file": path.name,
            "download_status": result["manifest_row"]["download_status"],
            "row_count_raw": result["manifest_row"]["row_count_raw"],
            "row_count_valid": result["manifest_row"]["row_count_valid"],
            "row_count_filtered": result["manifest_row"]["row_count_filtered"],
            "excluded": result["excluded"],
            "date_start_utc": result["manifest_row"]["date_start_utc"],
            "date_end_utc": result["manifest_row"]["date_end_utc"],
            "confidence_value_counts_filtered": result["confidence_in_filtered"],
            "interim_parquet": result["out_path"],
        }
        print(
            f"  raw={result['manifest_row']['row_count_raw']:,} "
            f"valid={result['manifest_row']['row_count_valid']:,} "
            f"filtered={result['manifest_row']['row_count_filtered']:,}"
        )

    # Inventory JSON + CSV summary
    inv_json = REPORTS_DIR / "firms_raw_inventory.json"
    inv_json.write_text(json.dumps(inventory_rows, indent=2, default=str), encoding="utf-8")
    inv_csv = pd.DataFrame(
        [
            {
                "filename": r["filename"],
                "row_count": r["row_count"],
                "date_start": r["date_start"],
                "date_end": r["date_end"],
                "columns": "|".join(r["columns"]),
                "source_version": "|".join(r["source_version"]),
                "satellite": "|".join(r["satellite"]),
                "instrument": "|".join(r["instrument"]),
                "duplicate_rate": r["duplicate_rate"],
                "missing_coordinates_rate": r["missing_coordinates_rate"],
                "missing_timestamp_rate": r["missing_timestamp_rate"],
                "row_count_filtered_north_india": r.get("row_count_filtered_north_india"),
                "notes": r["notes"],
            }
            for r in inventory_rows
        ]
    )
    inv_csv.to_csv(REPORTS_DIR / "firms_raw_inventory.csv", index=False)

    manifest = pd.DataFrame(manifest_rows)
    manifest_path = INTERIM_DIR / "firms_coverage_manifest.csv"
    manifest.to_csv(manifest_path, index=False)

    # Also write JSON windows for existing code path (UTC date span of each successful file).
    windows = []
    for row in manifest_rows:
        if row["download_status"].startswith("ok") and row["date_start_utc"] and row["date_end_utc"]:
            windows.append(
                {
                    "start": row["date_start_utc"],
                    "end": row["date_end_utc"],
                    "year": row["year"],
                    "kind": "viirs_snpp_india_annual",
                    "source_file": row["source_file"],
                    "bbox": BBOX,
                    "radius_km_max": 500,
                }
            )
    # Keep a derived coverage JSON next to interim (do not overwrite raw/firms_coverage.json semantics blindly —
    # feature code will prefer interim CSV).
    cov_json = {
        "schema_version": 2,
        "bbox": BBOX,
        "radii_km": [25, 50, 100, 200, 500],
        "source": "prepare_firms_north_india",
        "notes": (
            "firms_coverage_flag=1 only when station-hour falls inside a successful raw-file "
            "date span (see firms_coverage_manifest.csv). Zero fires with coverage=1 means "
            "no detections; coverage=0 means uncovered/failed period."
        ),
        "windows": windows,
        "confidence_threshold": None,
    }
    (INTERIM_DIR / "firms_coverage.json").write_text(json.dumps(cov_json, indent=2), encoding="utf-8")

    years_ok = [int(y) for y, v in validation["years"].items() if str(v["download_status"]).startswith("ok")]
    validation["years_covered"] = sorted(years_ok)
    validation["expected_years"] = list(range(2016, 2025))
    validation["coverage_complete_2016_2024"] = sorted(years_ok) == list(range(2016, 2025))
    validation["manifest_csv"] = str(manifest_path)
    validation["inventory_json"] = str(inv_json)
    validation["total_filtered_rows"] = int(sum(r["row_count_filtered"] for r in manifest_rows))

    val_path = REPORTS_DIR / "firms_north_india_validation.json"
    val_path.write_text(json.dumps(validation, indent=2, default=str), encoding="utf-8")

    # Markdown validation report
    md = [
        "# FIRMS North-India validation report",
        "",
        "## Naming",
        "",
        "This dataset is **FIRMS active-fire detections** (VIIRS-SNPP). "
        "It is **not** labelled as confirmed crop-residue burning; crop-burning influence "
        "is a derived predictive signal only.",
        "",
        "## Source region (interim filter)",
        "",
        f"- Longitude {BBOX['west']}–{BBOX['east']}, Latitude {BBOX['south']}–{BBOX['north']}",
        "- Includes Delhi-NCR and upwind North India; raw India-wide CSVs left untouched.",
        "",
        "## Timezone",
        "",
        "`acq_date` + zero-padded `acq_time` parsed as **UTC**.",
        "",
        "## Confidence",
        "",
        "**No confidence threshold** was applied when writing interim parquet files. "
        "`confidence` and `type` are preserved.",
        "",
        "## Coverage years",
        "",
        f"- Expected: 2016–2024",
        f"- Successful: {sorted(years_ok)}",
        f"- Complete: {validation['coverage_complete_2016_2024']}",
        "",
        f"- Total filtered rows: {validation['total_filtered_rows']:,}",
        "",
        "## Artifacts",
        "",
        f"- Inventory: `reports/firms_raw_inventory.csv` / `.json`",
        f"- Manifest: `data/interim/fires/firms_coverage_manifest.csv`",
        f"- Per-year: `data/interim/fires/firms_north_india_YYYY.parquet`",
        "",
        "## Per-year summary",
        "",
        "| Year | Raw | Valid | Filtered | Status |",
        "| --- | ---: | ---: | ---: | --- |",
    ]
    for y in sorted(validation["years"], key=int):
        v = validation["years"][y]
        md.append(
            f"| {y} | {v['row_count_raw']:,} | {v['row_count_valid']:,} | "
            f"{v['row_count_filtered']:,} | {v['download_status']} |"
        )
    (REPORTS_DIR / "firms_north_india_validation.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"Wrote inventory, {len(manifest_rows)} manifest rows, validation -> {val_path}")


if __name__ == "__main__":
    main()
