"""Finalize primary pollution archive + AQI reference; validate for unified training.

Does not modify raw files. Does not train models.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.config import load_config, resolve_path, station_index, timezone_name
from src.ingest.cpcb_aqi_wide import write_cpcb_aqi_processed
from src.utils import ensure_ist, setup_logging, write_parquet

LOGGER = setup_logging("ingest.finalize_pollution")

HOURLY_REL = "data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet"
REFERENCE_REL = "data/processed/pollution/cpcb_aqi_ncr_reference.parquet"
CLIP = {
    "pm25": (0, 1500),
    "pm10": (0, 3000),
    "no2": (0, 1000),
    "so2": (0, 2000),
    "co": (0, 50),
    "o3": (0, 800),
    "nh3": (0, 2000),
}
NCR_LON = (76.5, 78.0)
NCR_LAT = (27.5, 29.2)


def rematch_station_ids(df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Re-apply name→yaml matching (aliases + exact/fuzzy) using station_name_raw.

    Used after adding verified aliases so UNMATCHED_* rows can promote to yaml IDs
    without re-reading India-wide raw CSVs.
    """
    from src.ingest.cpcb_aqi_wide import (
        STATION_ALIAS_EVIDENCE,
        _norm_name,
        build_station_name_crosswalk,
        match_station_name,
    )

    out = df.copy()
    if "station_name_raw" not in out.columns:
        return out, {"status": "SKIPPED_NO_station_name_raw"}

    crosswalk = build_station_name_crosswalk()
    before_ids = set(out["station_id"].astype(str).unique())
    name_to_sid: dict[str, str] = {}
    match_rows: list[dict[str, Any]] = []
    for n in out["station_name_raw"].astype(str).drop_duplicates():
        m = match_station_name(n, crosswalk)
        m["station_name_raw"] = n
        match_rows.append(m)
        if m.get("station_id"):
            name_to_sid[n] = str(m["station_id"])
        else:
            slug = _norm_name(n).replace(" ", "_").upper()[:40]
            name_to_sid[n] = f"UNMATCHED_{slug}"

    out["station_id"] = out["station_name_raw"].astype(str).map(name_to_sid)
    after_ids = set(out["station_id"].astype(str).unique())
    alias_ids = sorted(
        {
            str(r["station_id"])
            for r in match_rows
            if r.get("match_status") == "matched_alias" and r.get("station_id")
        }
    )
    alias_hits = []
    meta = station_index()
    for sid in alias_ids:
        ev = STATION_ALIAS_EVIDENCE.get(sid, {})
        alias_hits.append(
            {
                "configured_id": sid,
                "actual_source_name": ev.get("source_name"),
                "yaml_name": ev.get("yaml_name"),
                "latitude": (meta.get(sid) or {}).get("latitude"),
                "longitude": (meta.get(sid) or {}).get("longitude"),
                "reason": ev.get("reason"),
                "match_status": "matched_alias",
            }
        )
    return out, {
        "status": "OK",
        "n_names": int(len(name_to_sid)),
        "alias_mappings": alias_hits,
        "yaml_ids_gained": sorted((after_ids & set(meta.keys())) - (before_ids & set(meta.keys()))),
        "n_station_ids_before": len(before_ids),
        "n_station_ids_after": len(after_ids),
        "n_yaml_matched_after_remap": int(sum(1 for s in after_ids if s in meta)),
    }


def enrich_hourly_for_loader(path: Path | None = None) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Add location_id / lat / lon from locations.yaml; flag unmatched stations."""
    path = path or resolve_path(HOURLY_REL)
    df = pd.read_parquet(path)
    df["timestamp"] = ensure_ist(df["timestamp"]).dt.floor("h")
    rematch_meta: dict[str, Any] = {}
    if "station_name_raw" in df.columns:
        df, rematch_meta = rematch_station_ids(df)
    meta = station_index()
    df["location_id"] = df["station_id"].map(lambda s: (meta.get(s) or {}).get("location_id"))
    df["latitude"] = df["station_id"].map(lambda s: (meta.get(s) or {}).get("latitude"))
    df["longitude"] = df["station_id"].map(lambda s: (meta.get(s) or {}).get("longitude"))
    df["yaml_matched"] = df["station_id"].isin(meta.keys()).astype(int)
    df["pollution_primary"] = 1
    df["data_role"] = "CPCB_POLLUTANT_NCR_HOURLY_PRIMARY"
    # Multiple raw station names can map to one yaml station_id → collapse to one row/hour
    before = len(df)
    num_cols = [c for c in CLIP if c in df.columns]
    extra_num = [c for c in ("no", "nox") if c in df.columns]
    sort_cols = ["station_id", "timestamp"]
    df = df.sort_values(["station_id", "timestamp", "source_year"] if "source_year" in df.columns else sort_cols)
    # Mean numeric pollutants within station-hour; keep last provenance fields
    agg = {c: "mean" for c in num_cols + extra_num}
    for c in ("station_name_raw", "source_file", "source_year", "location_id", "latitude", "longitude", "yaml_matched", "aggregation", "data_role", "pollution_primary"):
        if c in df.columns:
            agg[c] = "last"
    df = df.groupby(["station_id", "timestamp"], as_index=False).agg(agg)
    # Impossible-value flags (do not silent-drop)
    for col, (lo, hi) in CLIP.items():
        if col not in df.columns:
            continue
        s = pd.to_numeric(df[col], errors="coerce")
        df[f"{col}_out_of_range"] = ((s < lo) | (s > hi)) & s.notna()
    meta_extra = {
        "rows_before_station_hour_collapse": before,
        "rows_after_collapse": int(len(df)),
        "rematch": rematch_meta,
    }
    return df, {
        "path": str(path),
        "rows": int(len(df)),
        **meta_extra,
        "n_stations": int(df["station_id"].nunique()),
        "n_yaml_matched_stations": int(df.loc[df["yaml_matched"] == 1, "station_id"].nunique())
        if "yaml_matched" in df.columns
        else None,
        "n_unmatched_stations": int(df.loc[df["yaml_matched"] == 0, "station_id"].nunique())
        if "yaml_matched" in df.columns
        else None,
        "timestamp_min": str(df["timestamp"].min()),
        "timestamp_max": str(df["timestamp"].max()),
        "timezone": timezone_name(),
        "aggregation": "mean_of_available_15min then mean across colliding station_name_raw→station_id",
        "units": "µg/m³ for PM/NO2/SO2/O3/NH3; CO mg/m³ (from CPCB headers)",
        "source_files": "data/raw/pollution/cpcb-aqi-2019.csv … cpcb-aqi-2025.csv (NCR filter)",
        "not_from": "cpcb-aqi-ncr.csv (AQI-wide — separate reference)",
        "duplicate_collapse_rule": "groupby station_id+timestamp; mean pollutants; last provenance",
    }


def validate_pollution_primary(df: pd.DataFrame) -> pd.DataFrame:
    """Return per-check validation rows for reports/data_audit/pollution_validation.csv."""
    rows = []
    required = ["timestamp", "station_id", "pm25", "pm10"]
    for c in required:
        rows.append(
            {
                "check": f"required_column_{c}",
                "status": "PASS" if c in df.columns else "FAIL",
                "detail": "present" if c in df.columns else "missing",
            }
        )
    dups = int(df.duplicated(["station_id", "timestamp"]).sum())
    rows.append({"check": "duplicate_station_timestamp", "status": "PASS" if dups == 0 else "FAIL", "detail": str(dups)})
    ts = pd.to_datetime(df["timestamp"])
    rows.append(
        {
            "check": "timestamp_tz_aware",
            "status": "PASS" if getattr(ts.dt, "tz", None) is not None else "FAIL",
            "detail": str(ts.dt.tz),
        }
    )
    rows.append(
        {
            "check": "date_range",
            "status": "PASS",
            "detail": f"{ts.min()} .. {ts.max()}",
        }
    )
    if "latitude" in df.columns and "longitude" in df.columns:
        matched = df["yaml_matched"] == 1 if "yaml_matched" in df.columns else df["latitude"].notna()
        lat = pd.to_numeric(df.loc[matched, "latitude"], errors="coerce")
        lon = pd.to_numeric(df.loc[matched, "longitude"], errors="coerce")
        out = int(((lat < NCR_LAT[0]) | (lat > NCR_LAT[1]) | (lon < NCR_LON[0]) | (lon > NCR_LON[1])).sum())
        rows.append(
            {
                "check": "matched_coords_in_ncr_bbox",
                "status": "PASS" if out == 0 else "FAIL",
                "detail": f"outside={out}",
            }
        )
    for col, (lo, hi) in CLIP.items():
        if col not in df.columns:
            continue
        s = pd.to_numeric(df[col], errors="coerce")
        oor = int((((s < lo) | (s > hi)) & s.notna()).sum())
        miss = float(s.isna().mean())
        rows.append(
            {
                "check": f"pollutant_{col}",
                "status": "WARN" if oor else "PASS",
                "detail": f"missing_pct={miss:.4f}; out_of_range={oor}; min={s.min()}; max={s.max()}",
            }
        )
    rows.append(
        {
            "check": "no_silent_drop_policy",
            "status": "PASS",
            "detail": "out_of_range flagged with *_out_of_range columns; rows retained",
        }
    )
    return pd.DataFrame(rows)


def write_aqi_reference() -> dict[str, Any]:
    """Ensure AQI-wide reference parquet exists (separate from pollutant primary)."""
    src = resolve_path("data/processed/pollution/cpcb_aqi_ncr_hourly.parquet")
    dst = resolve_path(REFERENCE_REL)
    if not src.exists():
        write_cpcb_aqi_processed()
    if src.exists():
        df = pd.read_parquet(src)
        df["data_role"] = "CPCB_AQI_NCR_REFERENCE_NOT_POLLUTANT"
        df["is_aqi_not_concentration"] = 1
        write_parquet(df, dst)
        return {
            "path": str(dst),
            "rows": int(len(df)),
            "role": "AQI reference/validation only — not pollutant training input",
            "source_raw": "data/raw/pollution/cpcb-aqi-ncr.csv",
        }
    return {"path": str(dst), "status": "MISSING_SOURCE"}


def finalize_primary_pollution() -> dict[str, Any]:
    df, meta = enrich_hourly_for_loader()
    out = resolve_path(HOURLY_REL)
    write_parquet(df, out)
    validation = validate_pollution_primary(df)
    reports = resolve_path("reports/data_audit")
    reports.mkdir(parents=True, exist_ok=True)
    validation.to_csv(reports / "pollution_validation.csv", index=False)
    aqi_ref = write_aqi_reference()
    report = {
        "primary": meta,
        "validation_summary": validation.to_dict(orient="records"),
        "aqi_reference": aqi_ref,
        "truncated_master_csv": {
            "path": "data/raw/pollution/delhi_ncr_all_stations_2016_2026.csv",
            "role": "RAW_REFERENCE_SMOKE_TEST_ONLY",
            "actual_coverage": "2016-01-01 → 2019-02-23 (Excel truncation)",
            "not_primary": True,
        },
    }
    (reports / "pollution_primary_finalize.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    LOGGER.info("Primary pollution finalized → %s (%s rows)", out, f"{len(df):,}")
    return report


if __name__ == "__main__":
    print(json.dumps(finalize_primary_pollution(), indent=2, default=str)[:3000])
