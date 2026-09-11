"""Chunked inventory + NCR filter for India-wide CPCB 15-min pollutant CSVs.

Raw files ``data/raw/pollution/cpcb-aqi-YYYY.csv`` are immutable.
Despite the filename, these are **pollutant + on-site met** tables (not AQI-only).
``cpcb-aqi-ncr.csv`` is a separate wide hourly AQI schema and must not be concatenated.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Iterator

import numpy as np
import pandas as pd

from src.config import resolve_path, station_index
from src.ingest.cpcb_aqi_wide import _norm_name, build_station_name_crosswalk, match_station_name
from src.utils import ensure_ist, setup_logging, write_parquet

LOGGER = setup_logging("ingest.cpcb_pollutant_yearly")

RAW_GLOB = "cpcb-aqi-*.csv"
NCR_EXCLUDE = "cpcb-aqi-ncr.csv"

# Canonical rename map (µ encoded variously in headers)
POLLUTANT_RENAME = {
    "Station ID": "city_site_id",
    "State": "state",
    "City": "city",
    "Station Name": "station_name_raw",
    "Timestamp": "timestamp_raw",
}

# Substring match for pollutant columns (units in header)
CANONICAL_POLLUTANTS = {
    "pm25": ("PM2.5",),
    "pm10": ("PM10",),
    "no": ("NO (",),
    "no2": ("NO2",),
    "nox": ("NOx",),
    "nh3": ("NH3",),
    "so2": ("SO2",),
    "co": ("CO (",),
    "o3": ("Ozone",),
    "benzene": ("Benzene",),
    "toluene": ("Toluene",),
    "xylene": ("Xylene",),
    "o_xylene": ("O Xylene",),
    "eth_benzene": ("Eth-Benzene",),
    "mp_xylene": ("MP-Xylene",),
    "temperature": ("AT (",),
    "humidity": ("RH (",),
    "wind_speed": ("WS (",),
    "wind_direction": ("WD (",),
    "rainfall": ("RF (",),
    "rainfall_total": ("TOT-RF",),
    "solar_radiation": ("SR (",),
    "pressure": ("BP (",),
    "vertical_wind": ("VWS (",),
}

# NCR geographic filter (city names as they appear in CPCB exports)
NCR_CITIES = {
    "delhi",
    "new delhi",
    "faridabad",
    "ghaziabad",
    "gurugram",
    "gurgaon",
    "noida",
    "greater noida",
}
NCR_STATES = {"delhi", "haryana", "uttar pradesh"}


def yearly_raw_files() -> list[Path]:
    root = resolve_path("data/raw/pollution")
    out = []
    for p in sorted(root.glob(RAW_GLOB)):
        if p.name.lower() == NCR_EXCLUDE.lower():
            continue
        # only year files like cpcb-aqi-2019.csv
        if re.fullmatch(r"cpcb-aqi-\d{4}\.csv", p.name, flags=re.I):
            out.append(p)
    return out


def _find_col(columns: list[str], prefixes: tuple[str, ...]) -> str | None:
    """Match header by prefix (avoids 'Xylene' matching 'O Xylene')."""
    for pref in prefixes:
        for c in columns:
            if c.startswith(pref):
                return c
    return None


def normalize_columns(df: pd.DataFrame) -> pd.DataFrame:
    cols = list(df.columns)
    # Longer / more specific names first
    ordered = [
        ("o_xylene", ("O Xylene",)),
        ("mp_xylene", ("MP-Xylene",)),
        ("eth_benzene", ("Eth-Benzene",)),
        ("pm25", ("PM2.5",)),
        ("pm10", ("PM10",)),
        ("no2", ("NO2",)),
        ("nox", ("NOx",)),
        ("nh3", ("NH3",)),
        ("so2", ("SO2",)),
        ("co", ("CO (",)),
        ("o3", ("Ozone",)),
        ("benzene", ("Benzene",)),
        ("toluene", ("Toluene",)),
        ("xylene", ("Xylene",)),
        ("no", ("NO (",)),
        ("temperature", ("AT (",)),
        ("humidity", ("RH (",)),
        ("wind_speed", ("WS (",)),
        ("wind_direction", ("WD (",)),
        ("rainfall_total", ("TOT-RF",)),
        ("rainfall", ("RF (",)),
        ("solar_radiation", ("SR (",)),
        ("pressure", ("BP (",)),
        ("vertical_wind", ("VWS (",)),
    ]
    rename = {}
    used = set()
    for canon, prefs in ordered:
        hit = _find_col(cols, prefs)
        if hit and hit not in used:
            rename[hit] = canon
            used.add(hit)
    for k, v in POLLUTANT_RENAME.items():
        if k in df.columns:
            rename[k] = v
    return df.rename(columns=rename)


def is_ncr_row(state: str, city: str) -> bool:
    st = str(state or "").strip().lower()
    ct = str(city or "").strip().lower()
    if ct in NCR_CITIES:
        return True
    # Delhi state always
    if st == "delhi":
        return True
    # Haryana / UP only if city is known NCR city (already covered) — avoid whole-state
    return False


def schema_fingerprint(path: Path) -> dict[str, Any]:
    df = pd.read_csv(path, nrows=0)
    cols = list(df.columns)
    return {
        "path": str(path),
        "name": path.name,
        "size_mb": round(path.stat().st_size / 1e6, 2),
        "n_columns": len(cols),
        "columns": cols,
        "has_timestamp": "Timestamp" in cols,
        "has_date_wide_hours": "Date" in cols and any(c.endswith(":00:00") for c in cols),
        "schema_family": "pollutant_15min_long" if "Timestamp" in cols else "unknown",
    }


def compare_yearly_schemas() -> dict[str, Any]:
    fps = [schema_fingerprint(p) for p in yearly_raw_files()]
    colsets = {f["name"]: f["columns"] for f in fps}
    names = list(colsets)
    identical = all(colsets[names[0]] == colsets[n] for n in names[1:]) if names else True
    return {
        "n_files": len(fps),
        "files": [f["name"] for f in fps],
        "schemas_identical_across_years": identical,
        "fingerprints": fps,
        "vs_cpcb_aqi_ncr": {
            "compatible_for_concat": False,
            "reason": (
                "Yearly cpcb-aqi-YYYY.csv = long 15-min pollutant+met (Timestamp). "
                "cpcb-aqi-ncr.csv = wide daily×hour AQI values (Date + hour cols). "
                "Different value semantics; do not concatenate."
            ),
        },
    }


def iter_all_chunks(path: Path, chunksize: int = 250_000) -> Iterator[pd.DataFrame]:
    for chunk in pd.read_csv(path, chunksize=chunksize, low_memory=False):
        yield chunk


def inventory_yearly_file(path: Path, *, write_interim: bool = True) -> dict[str, Any]:
    """Stream one India-wide year file; inventory + optional NCR interim parquet."""
    LOGGER.info("Inventory %s ...", path.name)
    fp = schema_fingerprint(path)
    year = int(re.search(r"(\d{4})", path.name).group(1))
    n_rows_total = 0
    n_rows_ncr = 0
    n_rows_ncr_pm25 = 0
    stations: set[str] = set()
    cities: set[str] = set()
    states: set[str] = set()
    site_ids: set[str] = set()
    ts_min = None
    ts_max = None
    missing_pm25 = 0
    pm25_vals: list = []
    chunks_out: list[pd.DataFrame] = []

    for raw in iter_all_chunks(path):
        n_rows_total += len(raw)
        ct = raw["City"].astype(str).str.strip().str.lower()
        st = raw["State"].astype(str).str.strip().str.lower()
        mask = ct.isin(NCR_CITIES) | (st == "delhi")
        sub = raw.loc[mask]
        if not len(sub):
            continue
        n_rows_ncr += len(sub)
        stations.update(sub["Station Name"].astype(str).unique().tolist())
        cities.update(sub["City"].astype(str).unique().tolist())
        states.update(sub["State"].astype(str).unique().tolist())
        site_ids.update(sub["Station ID"].astype(str).unique().tolist())
        ts = pd.to_datetime(sub["Timestamp"], utc=True, errors="coerce")
        if ts.notna().any():
            t0, t1 = ts.min(), ts.max()
            ts_min = t0 if ts_min is None else min(ts_min, t0)
            ts_max = t1 if ts_max is None else max(ts_max, t1)
        pm_col = _find_col(list(sub.columns), ("PM2.5",))
        if pm_col:
            pm = pd.to_numeric(sub[pm_col], errors="coerce")
            missing_pm25 += int(pm.isna().sum())
            n_rows_ncr_pm25 += int(pm.notna().sum())
            sample = pm.dropna()
            if len(sample):
                pm25_vals.append(sample.iloc[:: max(len(sample) // 50, 1)].to_numpy())
        if write_interim:
            norm = normalize_columns(sub)
            norm["source_file"] = path.name
            norm["source_year"] = year
            chunks_out.append(norm)

    pm_arr = np.concatenate(pm25_vals) if pm25_vals else np.array([])
    report: dict[str, Any] = {
        **fp,
        "source_year": year,
        "rows_total_india": n_rows_total,
        "rows_ncr_filter": n_rows_ncr,
        "rows_ncr_with_pm25": n_rows_ncr_pm25,
        "ncr_missing_pm25": missing_pm25,
        "ncr_station_names": sorted(stations),
        "ncr_n_station_names": len(stations),
        "ncr_cities": sorted(cities),
        "ncr_states": sorted(states),
        "ncr_site_ids": sorted(site_ids),
        "ncr_n_site_ids": len(site_ids),
        "timestamp_min_utc": str(ts_min) if ts_min is not None else None,
        "timestamp_max_utc": str(ts_max) if ts_max is not None else None,
        "temporal_resolution_observed": "15-minute (from sample timestamps)",
        "timezone_in_file": "UTC offset in Timestamp (+0000)",
        "pm25_min_sample": float(np.nanmin(pm_arr)) if pm_arr.size else None,
        "pm25_max_sample": float(np.nanmax(pm_arr)) if pm_arr.size else None,
        "units_in_headers": True,
        "ncr_filter": {"cities": sorted(NCR_CITIES), "note": "City match; Delhi state included"},
    }

    if write_interim and chunks_out:
        frame = pd.concat(chunks_out, ignore_index=True)
        frame["timestamp_utc"] = pd.to_datetime(frame["timestamp_raw"], utc=True, errors="coerce")
        frame["timestamp"] = frame["timestamp_utc"].dt.tz_convert("Asia/Kolkata")
        report["ncr_duplicate_site_name_timestamp"] = int(
            frame.duplicated(["station_name_raw", "timestamp"]).sum()
        )
        report["ncr_duplicate_site_id_timestamp"] = int(
            frame.duplicated(["city_site_id", "timestamp"]).sum()
        )
        out_dir = resolve_path("data/interim/pollution")
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / f"cpcb_pollutant_ncr_{year}.parquet"
        write_parquet(frame, out_path)
        report["interim_parquet"] = str(out_path)
        report["interim_rows"] = int(len(frame))
        LOGGER.info(
            "%s India=%s NCR=%s stations=%s → %s",
            path.name,
            f"{n_rows_total:,}",
            f"{n_rows_ncr:,}",
            len(stations),
            out_path.name,
        )
    return report


def write_yearly_pollutant_inventory(*, years: list[int] | None = None, write_interim: bool = True) -> dict[str, Any]:
    schema = compare_yearly_schemas()
    files = yearly_raw_files()
    if years:
        files = [p for p in files if any(str(y) in p.name for y in years)]
    per_file = []
    for p in files:
        per_file.append(inventory_yearly_file(p, write_interim=write_interim))

    # Cross-year station union
    all_names: set[str] = set()
    for r in per_file:
        all_names.update(r.get("ncr_station_names") or [])

    report = {
        "schema_comparison": schema,
        "per_file": per_file,
        "ncr_station_names_union": sorted(all_names),
        "ncr_n_station_names_union": len(all_names),
        "cannot_concat_with_cpcb_aqi_ncr": True,
        "canonical_role": "India CPCB CAAQMS 15-min pollutants; NCR subset → data/interim/pollution/",
    }
    reports = resolve_path("reports")
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "cpcb_pollutant_yearly_inventory.json").write_text(
        json.dumps(report, indent=2, default=str), encoding="utf-8"
    )
    return report


def build_canonical_ncr_from_interim() -> dict[str, Any]:
    """Merge yearly NCR interim parquets into one processed table with provenance."""
    interim = resolve_path("data/interim/pollution")
    paths = sorted(interim.glob("cpcb_pollutant_ncr_*.parquet"))
    if not paths:
        return {"status": "NO_INTERIM", "paths": []}

    frames = [pd.read_parquet(p) for p in paths]
    df = pd.concat(frames, ignore_index=True)
    crosswalk = build_station_name_crosswalk()
    names = df["station_name_raw"].astype(str).drop_duplicates()
    match_rows = []
    for n in names:
        m = match_station_name(n, crosswalk)
        m["station_name_raw"] = n
        match_rows.append(m)
    match_df = pd.DataFrame(match_rows)
    df = df.merge(match_df, on="station_name_raw", how="left")
    unmatched = df["station_id"].isna()
    df.loc[unmatched, "station_id"] = (
        "UNMATCHED_"
        + df.loc[unmatched, "station_name_raw"].map(_norm_name).str.replace(" ", "_").str.upper().str.slice(0, 40)
    )

    before = len(df)
    # Prefer keep last if duplicate station_id+timestamp across years (should be rare)
    df = df.sort_values(["source_year", "timestamp"]).drop_duplicates(
        ["station_id", "timestamp"], keep="last"
    )
    out_dir = resolve_path("data/processed/pollution")
    out_dir.mkdir(parents=True, exist_ok=True)
    # Model-oriented: rows with at least pm25 or pm10 observed
    observed = df.dropna(subset=[c for c in ("pm25", "pm10") if c in df.columns], how="all")
    write_parquet(df, out_dir / "cpcb_pollutant_ncr_15min_full.parquet")
    write_parquet(observed, out_dir / "cpcb_pollutant_ncr_15min.parquet")

    # Hourly aggregate for compatibility with project hourly pipeline (mean of available 15-min)
    hourly = None
    if "timestamp" in df.columns and "pm25" in df.columns:
        work = observed.copy()
        work["timestamp_hour"] = work["timestamp"].dt.floor("h")
        agg_cols = [c for c in ["pm25", "pm10", "no2", "so2", "co", "o3", "nh3", "no", "nox"] if c in work.columns]
        hourly = (
            work.groupby(["station_id", "station_name_raw", "timestamp_hour", "source_file", "source_year"], dropna=False)[
                agg_cols
            ]
            .mean()
            .reset_index()
            .rename(columns={"timestamp_hour": "timestamp"})
        )
        hourly["aggregation"] = "mean_of_available_15min"
        hourly["data_role"] = "CPCB_POLLUTANT_NCR_HOURLY_FROM_15MIN"
        write_parquet(hourly, out_dir / "cpcb_pollutant_ncr_hourly.parquet")

    audit = {
        "status": "OK",
        "interim_files": [str(p) for p in paths],
        "rows_full": before,
        "rows_after_dedup": int(len(df)),
        "duplicates_removed": before - len(df),
        "rows_with_pm25_or_pm10": int(len(observed)),
        "n_stations": int(df["station_id"].nunique()),
        "n_matched": int(df.loc[df["match_status"].astype(str).str.startswith("matched"), "station_id"].nunique()),
        "timestamp_min": str(df["timestamp"].min()) if len(df) else None,
        "timestamp_max": str(df["timestamp"].max()) if len(df) else None,
        "hourly_rows": int(len(hourly)) if hourly is not None else 0,
        "outputs": {
            "full_15min": str(out_dir / "cpcb_pollutant_ncr_15min_full.parquet"),
            "observed_15min": str(out_dir / "cpcb_pollutant_ncr_15min.parquet"),
            "hourly": str(out_dir / "cpcb_pollutant_ncr_hourly.parquet"),
        },
        "note": "Hourly means are derived; raw 15-min preserved. No invented values.",
    }
    (resolve_path("reports") / "cpcb_pollutant_ncr_canonical.json").write_text(
        json.dumps(audit, indent=2, default=str), encoding="utf-8"
    )
    LOGGER.info("Canonical NCR pollutant table: %s rows, %s stations", audit["rows_after_dedup"], audit["n_stations"])
    return audit


if __name__ == "__main__":
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--years", nargs="*", type=int, default=None)
    ap.add_argument("--no-interim", action="store_true")
    ap.add_argument("--canonical-only", action="store_true")
    args = ap.parse_args()
    if args.canonical_only:
        print(json.dumps(build_canonical_ncr_from_interim(), indent=2, default=str))
    else:
        print(json.dumps(write_yearly_pollutant_inventory(years=args.years, write_interim=not args.no_interim), indent=2, default=str)[:2000])
        print(json.dumps(build_canonical_ncr_from_interim(), indent=2, default=str))
