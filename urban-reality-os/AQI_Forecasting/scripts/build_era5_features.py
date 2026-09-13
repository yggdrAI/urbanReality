"""Build processed ERA5 station-hour features from data/raw/era5_Data."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.config import resolve_path
from src.era5 import ERA5_ARCHIVE_REL, ERA5_PROCESSED_REL
from src.era5.discovery import build_inventory
from src.era5.extract import extract_station_hourly
from src.era5.features import add_causal_era5_features, prefix_era5_columns
from src.era5.grid import load_station_grid_map
from src.era5.qc import run_era5_qc
from src.utils import save_json, setup_logging, write_parquet

LOGGER = setup_logging("build_era5_features")


def build_era5_features(archive_root: str | None = None) -> Path:
    root = archive_root or ERA5_ARCHIVE_REL
    inventory = build_inventory(root, write=True)
    raw = extract_station_hourly(root, inventory=inventory)
    if raw.empty:
        raise RuntimeError(f"No ERA5 rows extracted from {resolve_path(root)}")

    feat = add_causal_era5_features(raw)
    # Drop free-text note before parquet (keep in QC/docs)
    note = None
    if "stagnation_proxy_note" in feat.columns:
        note = str(feat["stagnation_proxy_note"].dropna().iloc[0]) if feat["stagnation_proxy_note"].notna().any() else None
        feat = feat.drop(columns=["stagnation_proxy_note"])
    feat = prefix_era5_columns(feat)

    out_dir = resolve_path(ERA5_PROCESSED_REL)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "station_hourly.parquet"
    # Drop internal source cols from ML table but keep in sidecar sample
    drop_internal = [c for c in ("_source_file", "_source_member") if c in feat.columns]
    ml = feat.drop(columns=drop_internal)
    write_parquet(ml, out_path)

    # Optional year/month partitions for large archives
    if "timestamp" in ml.columns:
        tmp = ml.copy()
        tmp["_year"] = tmp["timestamp"].dt.year
        tmp["_month"] = tmp["timestamp"].dt.month
        part_root = out_dir / "station_hourly_parts"
        for (y, m), g in tmp.groupby(["_year", "_month"], sort=True):
            p = part_root / f"year={int(y)}" / f"month={int(m):02d}"
            write_parquet(g.drop(columns=["_year", "_month"]), p / "part.parquet")

    grid_map = load_station_grid_map()
    # QC on pre-prefix names: use raw+causal before prefix for readable report
    qc = run_era5_qc(add_causal_era5_features(raw).drop(columns=["stagnation_proxy_note"], errors="ignore"), grid_map)
    qc["n_stations_mapped"] = int(grid_map["mapped"].sum()) if "mapped" in grid_map.columns else None
    qc["n_files_processed"] = inventory.get("n_files")
    qc["coverage_utc"] = inventory.get("coverage_utc")
    qc["variables_found"] = inventory.get("variables_union")
    qc["preferred_mapping"] = inventory.get("preferred_variable_mapping")
    qc["stagnation_proxy_documentation"] = note
    qc["output_parquet"] = str(out_path)
    save_json(qc, out_dir / "qc_report.json")

    meta = {
        "rows": int(len(ml)),
        "columns": list(ml.columns),
        "stations": sorted(ml["station_id"].astype(str).unique().tolist()) if "station_id" in ml.columns else [],
        "timestamp_start": str(ml["timestamp"].min()) if len(ml) else None,
        "timestamp_end": str(ml["timestamp"].max()) if len(ml) else None,
        "archive_root": str(resolve_path(root)),
        "inventory": str(out_dir / "inventory.json"),
        "qc": str(out_dir / "qc_report.json"),
    }
    save_json(meta, out_dir / "build_manifest.json")
    LOGGER.info("ERA5 features written: %s (%s rows)", out_path, f"{len(ml):,}")
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Build station-level ERA5 features from data/raw/era5_Data")
    parser.add_argument(
        "--archive-root",
        default=None,
        help="Override archive root (default: data/raw/era5_Data)",
    )
    args = parser.parse_args()
    build_era5_features(args.archive_root)


if __name__ == "__main__":
    main()
