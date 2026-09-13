"""H12 weather train/serve parity audit (no promotion, no API bulk download)."""

from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import load_config, resolve_path  # noqa: E402
from src.horizon_models.leakage import run_leakage_suite  # noqa: E402
from src.horizon_models.recipes import classify_recipe_group  # noqa: E402
from src.utils import ensure_ist, save_json, setup_logging  # noqa: E402
from src.weather_horizon import HORIZON_WEATHER_COLUMNS, align_frame_weather_to_horizon  # noqa: E402
from src.weather_modes import WEATHER_SCHEMA_COLUMNS  # noqa: E402

LOGGER = setup_logging("h12_forecast_parity_audit")

CORE_WX = [
    "temperature",
    "humidity",
    "dew_point",
    "wind_speed",
    "wind_direction",
    "pressure",
    "precipitation",
    "cloud_cover",
    "visibility",
    "pbl_height",
]


def _describe(s: pd.Series) -> dict[str, Any]:
    x = pd.to_numeric(s, errors="coerce")
    return {
        "n": int(x.notna().sum()),
        "missing_pct": float(100.0 * x.isna().mean()) if len(x) else None,
        "mean": float(x.mean()) if x.notna().any() else None,
        "std": float(x.std()) if x.notna().sum() > 1 else None,
        "p10": float(x.quantile(0.10)) if x.notna().any() else None,
        "p50": float(x.quantile(0.50)) if x.notna().any() else None,
        "p90": float(x.quantile(0.90)) if x.notna().any() else None,
    }


def _load_h12_features() -> list[str]:
    path = resolve_path("models/trained/horizon_candidates/h12/feature_columns.json")
    return json.loads(path.read_text(encoding="utf-8"))


def _weather_feature_table(feats: list[str]) -> list[dict[str, Any]]:
    rows = []
    for c in feats:
        grp = classify_recipe_group(c)
        is_wx = grp == "weather" or c in HORIZON_WEATHER_COLUMNS or c in WEATHER_SCHEMA_COLUMNS
        is_wx = is_wx or any(
            c.startswith(p)
            for p in (
                "temperature",
                "humidity",
                "wind_speed",
                "wind_direction",
                "precipitation",
                "pressure",
                "pbl_height",
                "cloud_cover",
                "dew_point",
                "visibility",
                "surface_pressure",
                "wind_gusts",
                "sunshine",
                "heat_index",
                "wind_sin",
                "wind_cos",
                "is_day",
            )
        )
        if not is_wx:
            continue
        # Lag/roll of weather: origin-time history (not future)
        if "_lag_" in c or "_roll_" in c:
            rows.append(
                {
                    "feature": c,
                    "source": "historical_observation_as_of_origin_t",
                    "timestamp": "t or earlier (causal lag/roll)",
                    "observed_or_forecast": "observed_history",
                    "training_semantics": "as_of_origin_t (not shifted to t+12)",
                    "serving_semantics": "as_of_origin_t from live tip / history",
                    "future_leakage_risk": "low",
                }
            )
        elif c in HORIZON_WEATHER_COLUMNS or c in WEATHER_SCHEMA_COLUMNS or c in (
            "wind_sin",
            "wind_cos",
            "heat_index",
            "pbl_height",
            "is_day",
            "sunshine_duration",
            "surface_pressure",
            "wind_speed_925hPa",
            "wind_direction_925hPa",
            "wind_speed_850hPa",
            "wind_direction_850hPa",
        ):
            rows.append(
                {
                    "feature": c,
                    "source": "observed_at_target_as_forecast_proxy (train) / open_meteo_current_forecast (serve)",
                    "timestamp": "TRAIN: observed weather at t+12 shifted onto origin; SERVE: Open-Meteo forecast for t+12",
                    "observed_or_forecast": "TRAIN=observed_future_proxy; SERVE=forecast",
                    "training_semantics": "weather.training_alignment=target_horizon → observed W(t+12)",
                    "serving_semantics": "apply_forecast_weather_to_features(..., target_ts=t+12)",
                    "future_leakage_risk": "high_for_train_serve_type_mismatch — not pollution leakage, but optimistic weather",
                }
            )
        else:
            rows.append(
                {
                    "feature": c,
                    "source": "ambiguous_weather_like",
                    "timestamp": "unknown",
                    "observed_or_forecast": "review",
                    "training_semantics": "see feature engineering",
                    "serving_semantics": "see live tip",
                    "future_leakage_risk": "review",
                }
            )
    return rows


def _dist_shift_from_fair_table(sample_n: int = 80_000) -> dict[str, Any]:
    """Compare origin-time observed weather vs t+12 observed (train proxy)."""
    path = resolve_path("data/processed/era5/horizon_fair_table.parquet")
    cols = ["station_id", "timestamp"] + [c for c in CORE_WX if True]
    # read only needed cols that exist
    import pyarrow.parquet as pq

    schema = pq.read_schema(path)
    use = [c for c in cols if c in schema.names]
    df = pd.read_parquet(path, columns=use)
    df["timestamp"] = ensure_ist(df["timestamp"]).dt.floor("h")
    if len(df) > sample_n:
        df = df.sample(sample_n, random_state=42).sort_values(["station_id", "timestamp"])

    origin = df.copy()
    aligned = align_frame_weather_to_horizon(df, 12)
    wx_cols = [c for c in CORE_WX if c in df.columns]
    out: dict[str, Any] = {
        "n_sample": int(len(df)),
        "variables": {},
        "note": (
            "origin = observed weather at forecast origin t; "
            "proxy_t12 = observed weather at t+12 (what h12 training currently uses as W_future)"
        ),
    }
    for c in wx_cols:
        o = _describe(origin[c])
        a = _describe(aligned[c])
        # paired delta where both present
        both = pd.to_numeric(origin[c], errors="coerce").notna() & pd.to_numeric(aligned[c], errors="coerce").notna()
        delta = None
        corr = None
        if both.sum() > 100:
            ov = pd.to_numeric(origin.loc[both, c], errors="coerce")
            av = pd.to_numeric(aligned.loc[both, c], errors="coerce")
            delta = float((av - ov).mean())
            corr = float(ov.corr(av)) if ov.std() > 0 and av.std() > 0 else None
        out["variables"][c] = {
            "origin_t_observed": o,
            "train_proxy_observed_t_plus_12": a,
            "mean_delta_proxy_minus_origin": delta,
            "corr_origin_vs_proxy": corr,
        }
    return out


def _live_forecast_cache_stats() -> dict[str, Any]:
    cfg = load_config()
    db = resolve_path(cfg.get("cache", {}).get("sqlite_path", "data/cache/api_cache.sqlite"))
    if not db.exists():
        return {"available": False, "reason": "api_cache.sqlite missing"}
    conn = sqlite3.connect(str(db))
    try:
        rows = conn.execute(
            """
            SELECT cache_key, retrieved_at, payload_json, payload_path
            FROM cache_entries
            WHERE namespace=?
            ORDER BY retrieved_at DESC
            LIMIT 40
            """,
            ("open_meteo_forecast",),
        ).fetchall()
    except Exception as exc:  # noqa: BLE001
        return {"available": False, "reason": f"sqlite_query_failed: {exc}"}
    finally:
        conn.close()

    if not rows:
        return {"available": False, "reason": "no open_meteo_forecast cache rows"}

    frames = []
    for key, retrieved, payload_json, payload_path in rows:
        data = None
        try:
            if payload_json:
                data = json.loads(payload_json)
            elif payload_path and Path(payload_path).exists():
                data = json.loads(Path(payload_path).read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            continue
        if not isinstance(data, dict):
            continue
        hourly = data.get("hourly") or {}
        if "time" not in hourly:
            continue
        frame = pd.DataFrame({"timestamp": hourly["time"]})
        mapping = {
            "temperature_2m": "temperature",
            "relative_humidity_2m": "humidity",
            "dew_point_2m": "dew_point",
            "precipitation": "precipitation",
            "pressure_msl": "pressure",
            "cloud_cover": "cloud_cover",
            "visibility": "visibility",
            "wind_speed_10m": "wind_speed",
            "wind_direction_10m": "wind_direction",
        }
        for src, dst in mapping.items():
            if src in hourly:
                frame[dst] = hourly[src]
        frame["cache_key"] = key
        frame["retrieved_at"] = retrieved
        frames.append(frame)

    if not frames:
        return {"available": False, "reason": "could_not_parse_forecast_payloads", "n_cache_rows": len(rows)}

    all_fc = pd.concat(frames, ignore_index=True)
    stats: dict[str, Any] = {
        "available": True,
        "n_cache_payloads_parsed": len(frames),
        "n_hourly_rows": int(len(all_fc)),
        "variables": {},
    }
    for c in CORE_WX:
        if c in all_fc.columns:
            stats["variables"][c] = _describe(all_fc[c])
    lead12_rows = []
    for fr in frames:
        if len(fr) > 12:
            lead12_rows.append(fr.iloc[12])
    if lead12_rows:
        lead12 = pd.DataFrame(lead12_rows)
        stats["lead_approx_12h"] = {c: _describe(lead12[c]) for c in CORE_WX if c in lead12.columns}
        stats["lead_note"] = (
            "Approximate: 12th hourly step in each live forecast payload "
            "(not guaranteed exact lead from issuance time)."
        )
    return stats


def _inventory() -> dict[str, Any]:
    cfg = load_config()
    paths = {
        "historical_forecast_hourly_expected": resolve_path(
            "data/processed/weather/historical_forecast_hourly.parquet"
        ),
        "weather_ncr_hourly": resolve_path("data/processed/weather/weather_ncr_hourly.parquet"),
        "open_meteo_ncr": resolve_path("data/raw/weather/open_meteo_ncr.parquet"),
        "api_cache": resolve_path(cfg.get("cache", {}).get("sqlite_path", "data/cache/api_cache.sqlite")),
        "era5_station_hourly": resolve_path("data/processed/era5/station_hourly.parquet"),
        "forecast_aware_status": resolve_path("reports/forecast_aware_weather_status.json"),
    }
    inv = []
    for name, p in paths.items():
        inv.append(
            {
                "name": name,
                "path": str(p),
                "exists": p.exists(),
                "size_mb": round(p.stat().st_size / 1e6, 2) if p.exists() else None,
            }
        )
    hf_exists = paths["historical_forecast_hourly_expected"].exists()
    return {
        "historical_forecast_archive_present": hf_exists,
        "paths": inv,
        "api_probe": (
            json.loads(paths["forecast_aware_status"].read_text(encoding="utf-8"))
            if paths["forecast_aware_status"].exists()
            else None
        ),
    }


def main() -> None:
    reports = resolve_path("reports/horizon_models")
    reports.mkdir(parents=True, exist_ok=True)

    feats = _load_h12_features()
    wx_table = _weather_feature_table(feats)

    # Leakage on fair table sample
    fair = resolve_path("data/processed/era5/horizon_fair_table.parquet")
    leak = {"all_passed": None}
    if fair.exists():
        # light sample for target check
        df = pd.read_parquet(
            fair,
            columns=[c for c in ["station_id", "timestamp", "aqi", "target_aqi_h12"] if True],
        )
        # only load columns that exist
        import pyarrow.parquet as pq

        names = set(pq.read_schema(fair).names)
        cols = [c for c in ["station_id", "timestamp", "aqi", "target_aqi_h12"] if c in names]
        df = pd.read_parquet(fair, columns=cols)
        if len(df) > 200_000:
            # keep contiguous per-station chunks via random stations
            keep = df["station_id"].drop_duplicates().sample(min(8, df["station_id"].nunique()), random_state=42)
            df = df[df["station_id"].isin(keep)]
        leak = run_leakage_suite(df, feats, 12)

    # Forbidden feature checks
    forbidden = [c for c in feats if str(c).startswith("target_")]
    era5 = [c for c in feats if str(c).startswith("era5_")]
    pollution_future_risk = [c for c in feats if "target" in c.lower()]

    inv = _inventory()
    dist = _dist_shift_from_fair_table()
    live = _live_forecast_cache_stats()

    # Classification
    if inv["historical_forecast_archive_present"]:
        decision = "A_or_C_pending_forecast_like_eval"
        decision_label = "INCOMPLETE — archive present but forecast-like eval not run in this script path"
    else:
        decision = "B"
        decision_label = "PROMISING BUT NEEDS MORE VALIDATION"

    payload = {
        "decision": decision,
        "decision_label": decision_label,
        "promote_h12": False,
        "production_untouched": True,
        "n_features": len(feats),
        "feature_list": feats,
        "weather_features": wx_table,
        "n_weather_features_flagged": len(wx_table),
        "n_future_proxy_weather": sum(1 for r in wx_table if r.get("future_leakage_risk", "").startswith("high")),
        "leakage_suite": leak,
        "feature_hygiene": {
            "target_cols_in_features": forbidden,
            "era5_in_h12": era5,
            "ok_no_targets": not forbidden,
            "ok_no_era5": not era5,
            "pollution_name_hits": pollution_future_risk,
        },
        "weather_inventory": inv,
        "distribution_shift_origin_vs_train_proxy": dist,
        "live_forecast_cache_distribution": live,
        "historical_forecast_like_validation": {
            "ran": False,
            "reason": "HISTORICAL FORECAST DATA GAP — data/processed/weather/historical_forecast_hourly.parquet absent",
        },
    }
    save_json(payload, reports / "H12_FORECAST_PARITY_AUDIT.json")
    print(json.dumps({"decision": decision_label, "hf_present": inv["historical_forecast_archive_present"], "leakage": leak.get("all_passed")}, indent=2))


if __name__ == "__main__":
    main()
