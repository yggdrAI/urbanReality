"""Ingest CPCB wide-format hourly AQI CSV into canonical long time series.

Raw file ``data/raw/pollution/cpcb-aqi-ncr.csv`` is immutable.

Critical schema notes (do not misinterpret):
- Hour columns hold **CPCB AQI** values, not pollutant concentrations.
- ``Station ID`` is a *city/site group id* (only 5 unique values); true station
  identity is ``Station Name``. Canonical ``station_id`` is matched to
  ``config/locations.yaml`` by normalized name where possible.
"""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.config import load_config, resolve_path, station_index, timezone_name
from src.utils import ensure_ist, setup_logging, write_parquet

LOGGER = setup_logging("ingest.cpcb_aqi_wide")

RAW_REL = "data/raw/pollution/cpcb-aqi-ncr.csv"
HOUR_COLS = [f"{h:02d}:00:00" for h in range(24)]


def _norm_name(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s))
    s = s.encode("ascii", "ignore").decode("ascii")
    s = s.lower()
    s = re.sub(r"[^a-z0-9]+", " ", s)
    # Drop agency suffixes that vary
    for tok in ("dpcc", "cpcb", "imd", "iitm", "uppcb", "hspcb", "delhi", "noida", "ghaziabad", "gurugram", "faridabad", "greater"):
        s = re.sub(rf"\b{tok}\b", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


# Explicit CPCB Station Name → locations.yaml ID aliases.
# Only verified known CAAQMS naming variants (same physical monitors).
# Keys are `_norm_name` of the CPCB `station_name_raw` string.
STATION_NAME_ALIASES: dict[str, str] = {
    # CPCB: "Jawaharlal Nehru Stadium, Delhi - DPCC" ↔ yaml DEL_JLN "JLN Stadium"
    "jawaharlal nehru stadium": "DEL_JLN",
    # CPCB: "Pusa, Delhi - IMD" ↔ yaml DEL_PUS "Pusa Campus"
    "pusa": "DEL_PUS",
    # CPCB: "R K Puram, Delhi - DPCC" ↔ yaml DEL_RKP "RK Puram"
    "r k puram": "DEL_RKP",
    # CPCB: "Rohini, Delhi - DPCC" ↔ yaml DEL_ROH "Rohini Sector 16"
    "rohini": "DEL_ROH",
    # CPCB hyphen variants for Dwarka Sector 8
    "dwarka sector 8": "DEL_DWK",
    "dwarka sector8": "DEL_DWK",
    # Major Dhyan Chand National Stadium ↔ yaml short name
    "major dhyan chand national stadium": "DEL_MDC",
    "dr karni singh shooting range": "DEL_KSR",
}

# Human-readable provenance for audits / rematch reports.
STATION_ALIAS_EVIDENCE: dict[str, dict[str, str]] = {
    "DEL_JLN": {
        "source_name": "Jawaharlal Nehru Stadium, Delhi - DPCC",
        "yaml_name": "JLN Stadium, Delhi",
        "reason": "Same CPCB CAAQMS site; JLN is the standard abbreviation for Jawaharlal Nehru Stadium",
    },
    "DEL_PUS": {
        "source_name": "Pusa, Delhi - IMD",
        "yaml_name": "Pusa Campus, Delhi",
        "reason": "Same Pusa / IARI campus IMD monitor; yaml adds Campus qualifier",
    },
    "DEL_RKP": {
        "source_name": "R K Puram, Delhi - DPCC",
        "yaml_name": "RK Puram, Delhi",
        "reason": "Same DPCC RK Puram monitor; spacing/punctuation variant of station name",
    },
    "DEL_ROH": {
        "source_name": "Rohini, Delhi - DPCC",
        "yaml_name": "Rohini Sector 16, Delhi",
        "reason": "Same DPCC Rohini CAAQMS (Sector 16); CPCB short name omits sector",
    },
}


def build_station_name_crosswalk() -> pd.DataFrame:
    """Map CPCB Station Name → project station_id using locations.yaml coordinates/names."""
    meta = station_index()
    rows = []
    for sid, m in meta.items():
        rows.append(
            {
                "station_id": sid,
                "station_name_yaml": m.get("station_name"),
                "location_id": m.get("location_id"),
                "latitude": m.get("latitude"),
                "longitude": m.get("longitude"),
                "name_norm": _norm_name(m.get("station_name") or sid),
            }
        )
    return pd.DataFrame(rows)


def match_station_name(name: str, crosswalk: pd.DataFrame) -> dict[str, Any]:
    """Best-effort name match. Returns match_status matched|unmatched."""
    norm = _norm_name(name)
    if not norm:
        return {"station_id": None, "match_status": "unmatched", "match_score": 0.0}

    # Explicit verified aliases (deterministic; preferred over fuzzy)
    alias_sid = STATION_NAME_ALIASES.get(norm)
    if alias_sid is not None:
        hit = crosswalk[crosswalk["station_id"] == alias_sid]
        if len(hit) == 1:
            r = hit.iloc[0]
            return {
                "station_id": r["station_id"],
                "match_status": "matched_alias",
                "match_score": 1.0,
                "latitude": r["latitude"],
                "longitude": r["longitude"],
                "location_id": r["location_id"],
            }

    # Exact normalized match
    exact = crosswalk[crosswalk["name_norm"] == norm]
    if len(exact) == 1:
        r = exact.iloc[0]
        return {
            "station_id": r["station_id"],
            "match_status": "matched_exact",
            "match_score": 1.0,
            "latitude": r["latitude"],
            "longitude": r["longitude"],
            "location_id": r["location_id"],
        }

    # Token containment score
    best = None
    best_score = 0.0
    tokens = set(norm.split())
    for _, r in crosswalk.iterrows():
        yt = set(str(r["name_norm"]).split())
        if not yt:
            continue
        inter = len(tokens & yt)
        score = inter / max(len(tokens | yt), 1)
        # Require substantial overlap
        if inter >= 2 and score > best_score:
            best_score = score
            best = r
    if best is not None and best_score >= 0.45:
        return {
            "station_id": best["station_id"],
            "match_status": "matched_fuzzy",
            "match_score": float(best_score),
            "latitude": best["latitude"],
            "longitude": best["longitude"],
            "location_id": best["location_id"],
        }
    return {"station_id": None, "match_status": "unmatched", "match_score": float(best_score)}


def inventory_cpcb_aqi_wide(path: Path | None = None) -> dict[str, Any]:
    path = path or resolve_path(RAW_REL)
    df = pd.read_csv(path, low_memory=False)
    hours = [c for c in HOUR_COLS if c in df.columns]
    vals = pd.to_numeric(df[hours].stack(), errors="coerce")
    return {
        "path": str(path),
        "rows": int(len(df)),
        "columns": list(df.columns),
        "n_columns": int(df.shape[1]),
        "date_min": str(df["Date"].min()) if "Date" in df.columns else None,
        "date_max": str(df["Date"].max()) if "Date" in df.columns else None,
        "n_city_site_ids": int(df["Station ID"].nunique()) if "Station ID" in df.columns else None,
        "city_site_ids": sorted(df["Station ID"].dropna().astype(str).unique().tolist())
        if "Station ID" in df.columns
        else [],
        "n_station_names": int(df["Station Name"].nunique()) if "Station Name" in df.columns else None,
        "cities": sorted(df["City"].dropna().astype(str).unique().tolist()) if "City" in df.columns else [],
        "states": sorted(df["State"].dropna().astype(str).unique().tolist()) if "State" in df.columns else [],
        "duplicate_full_rows": int(df.duplicated().sum()),
        "duplicate_station_name_date": int(df.duplicated(["Station Name", "Date"]).sum())
        if {"Station Name", "Date"}.issubset(df.columns)
        else None,
        "duplicate_city_site_id_date": int(df.duplicated(["Station ID", "Date"]).sum())
        if {"Station ID", "Date"}.issubset(df.columns)
        else None,
        "hour_columns": hours,
        "hour_missing_rate_mean": float(df[hours].isna().mean().mean()) if hours else None,
        "aqi_nonnull": int(vals.notna().sum()),
        "aqi_min": float(vals.min()) if vals.notna().any() else None,
        "aqi_max": float(vals.max()) if vals.notna().any() else None,
        "aqi_median": float(vals.median()) if vals.notna().any() else None,
        "aqi_gt_500_rate": float((vals > 500).mean()) if vals.notna().any() else None,
        "value_semantics": "hourly CPCB AQI (not pollutant concentrations)",
        "station_id_semantics": "Station ID is city/site group; Station Name is station identity",
        "pollutant_columns_present": False,
        "raw_immutable": True,
    }


def melt_cpcb_aqi_wide(path: Path | None = None) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Convert wide daily×hour AQI table to long hourly series (Asia/Kolkata)."""
    path = path or resolve_path(RAW_REL)
    raw = pd.read_csv(path, low_memory=False)
    hours = [c for c in HOUR_COLS if c in raw.columns]
    if not hours:
        raise ValueError(f"No hour columns found in {path}")

    long = raw.melt(
        id_vars=[c for c in ["Station ID", "State", "City", "Station Name", "Date"] if c in raw.columns],
        value_vars=hours,
        var_name="hour_label",
        value_name="cpcb_aqi",
    )
    long["cpcb_aqi"] = pd.to_numeric(long["cpcb_aqi"], errors="coerce")
    # Preserve missing hours as NaN rows only when at least one hour that day was observed?
    # Spec: do not invent missing observations — keep NaN AQI rows for coverage audit,
    # but drop them from model-ready table later.
    long["hour"] = long["hour_label"].str.slice(0, 2).astype(int)
    # CPCB dashboards typically label local civil time; treat as Asia/Kolkata (not UTC).
    stamp = pd.to_datetime(long["Date"].astype(str) + " " + long["hour"].astype(str).str.zfill(2) + ":00:00")
    long["timestamp"] = ensure_ist(stamp)

    crosswalk = build_station_name_crosswalk()
    # Match unique station names once, then merge (avoid per-row Python map on millions of hours)
    names = long["Station Name"].astype(str).drop_duplicates()
    match_rows = []
    for n in names:
        m = match_station_name(n, crosswalk)
        m["Station Name"] = n
        match_rows.append(m)
    match_df = pd.DataFrame(match_rows)
    long = long.merge(match_df, on="Station Name", how="left")

    # Canonical station_id: matched yaml id, else stable hash from name
    unmatched_mask = long["station_id"].isna()
    long.loc[unmatched_mask, "station_id"] = (
        "UNMATCHED_" + long.loc[unmatched_mask, "Station Name"].map(_norm_name).str.replace(" ", "_").str.upper().str.slice(0, 40)
    )

    long = long.rename(
        columns={
            "Station ID": "city_site_id",
            "Station Name": "station_name_raw",
            "State": "state",
            "City": "city",
        }
    )
    long["data_role"] = "CPCB_AQI_WIDE_INGEST"
    long["timezone_assumption"] = "Asia/Kolkata (local civil time; not proven UTC)"
    keep = [
        "timestamp",
        "station_id",
        "station_name_raw",
        "city_site_id",
        "city",
        "state",
        "location_id",
        "latitude",
        "longitude",
        "cpcb_aqi",
        "match_status",
        "match_score",
        "data_role",
        "timezone_assumption",
    ]
    out = long[[c for c in keep if c in long.columns]].sort_values(["station_id", "timestamp"])
    # Drop exact duplicate station_id+timestamp (should be none if names unique)
    before = len(out)
    out = out.drop_duplicates(["station_id", "timestamp"], keep="last")
    audit = {
        "source_file": str(path),
        "rows_long_including_nan_aqi": before,
        "rows_after_dedup": int(len(out)),
        "rows_with_aqi": int(out["cpcb_aqi"].notna().sum()),
        "n_stations": int(out["station_id"].nunique()),
        "n_matched_stations": int(out.loc[out["match_status"].astype(str).str.startswith("matched"), "station_id"].nunique()),
        "n_unmatched_stations": int(out.loc[out["match_status"] == "unmatched", "station_id"].nunique()),
        "timestamp_min": str(out["timestamp"].min()),
        "timestamp_max": str(out["timestamp"].max()),
        "value_semantics": "cpcb_aqi only — no pm25/pm10/etc. in this source",
        "cannot_replace_pollutant_archive": True,
        "duplicates_removed": before - len(out),
    }
    return out.reset_index(drop=True), audit


def write_cpcb_aqi_processed() -> dict[str, Any]:
    inv = inventory_cpcb_aqi_wide()
    frame, audit = melt_cpcb_aqi_wide()
    out_dir = resolve_path("data/processed/pollution")
    out_dir.mkdir(parents=True, exist_ok=True)
    # Model-ready: only rows with observed AQI (do not invent)
    observed = frame.dropna(subset=["cpcb_aqi"]).copy()
    write_parquet(frame, out_dir / "cpcb_aqi_ncr_hourly_full.parquet")
    write_parquet(observed, out_dir / "cpcb_aqi_ncr_hourly.parquet")
    # Station match table
    st = (
        frame.groupby(["station_id", "station_name_raw", "match_status", "city_site_id", "city"], dropna=False)
        .agg(n_hours=("timestamp", "count"), n_aqi=("cpcb_aqi", "count"), latitude=("latitude", "first"), longitude=("longitude", "first"))
        .reset_index()
    )
    st.to_csv(out_dir / "cpcb_aqi_station_match.csv", index=False)
    report = {"inventory": inv, "audit": audit, "outputs": {
        "full": str(out_dir / "cpcb_aqi_ncr_hourly_full.parquet"),
        "observed": str(out_dir / "cpcb_aqi_ncr_hourly.parquet"),
        "station_match": str(out_dir / "cpcb_aqi_station_match.csv"),
    }}
    reports = resolve_path("reports")
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "cpcb_aqi_wide_ingest.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    LOGGER.info(
        "CPCB AQI wide ingest: %s observed hours, %s stations (%s matched)",
        f"{audit['rows_with_aqi']:,}",
        audit["n_stations"],
        audit["n_matched_stations"],
    )
    return report


if __name__ == "__main__":
    write_cpcb_aqi_processed()
