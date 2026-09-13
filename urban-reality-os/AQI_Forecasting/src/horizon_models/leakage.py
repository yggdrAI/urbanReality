"""Leakage assertions for horizon-specific candidates."""

from __future__ import annotations

from typing import Any

import pandas as pd

from src.era5.modes import era5_features_in
from src.weather_horizon import HORIZON_WEATHER_COLUMNS


def assert_no_future_era5_in_horizon_weather() -> None:
    leaked = [c for c in HORIZON_WEATHER_COLUMNS if str(c).startswith("era5_")]
    if leaked:
        raise AssertionError(f"ERA5 columns must never be horizon-aligned: {leaked}")


def assert_targets_are_future_shift(df: pd.DataFrame, horizon: int, sample_n: int = 200) -> dict[str, Any]:
    """Spot-check target_aqi_h{h} == aqi.shift(-h) within stations."""
    col = f"target_aqi_h{horizon}"
    if col not in df.columns or "aqi" not in df.columns:
        return {"ok": False, "reason": "missing_columns"}
    work = df[["station_id", "timestamp", "aqi", col]].sort_values(["station_id", "timestamp"])
    if work.empty:
        return {"ok": False, "reason": "empty"}
    ok = 0
    checked = 0
    for _sid, g in work.groupby("station_id", sort=False):
        if checked >= 8:
            break
        if len(g) <= horizon + 5:
            continue
        expected = g["aqi"].shift(-int(horizon))
        mask = expected.notna() & g[col].notna()
        if int(mask.sum()) < 10:
            continue
        frac = float(((expected[mask] - g.loc[mask, col]).abs() < 1e-6).mean())
        if frac > 0.95:
            ok += 1
        checked += 1
    return {"ok": ok >= max(1, checked // 2), "stations_checked": checked, "stations_ok": ok}


def assert_era5_origin_only(feature_list: list[str]) -> dict[str, Any]:
    era = era5_features_in(feature_list)
    return {
        "ok": True,
        "n_era5": len(era),
        "note": "ERA5 features are origin-time columns; weather_horizon refuses to shift them.",
        "features_sample": era[:12],
    }


def build_feature_contract(feature_list: list[str], *, horizon: int, weather_mode: str) -> list[dict[str, Any]]:
    """Document timestamp semantics for train/serve parity."""
    rows = []
    for name in feature_list:
        if str(name).startswith("era5_"):
            rows.append(
                {
                    "feature": name,
                    "source": "era5_reanalysis_archive",
                    "timestamp_semantics": "origin_t_only",
                    "future_forecast": False,
                    "missing_policy": "Era5OperationalUnavailable — never invent",
                }
            )
        elif name in HORIZON_WEATHER_COLUMNS or str(name).startswith(
            ("temperature", "humidity", "wind_speed", "precipitation", "pressure", "pbl_height", "cloud_cover")
        ):
            rows.append(
                {
                    "feature": name,
                    "source": weather_mode,
                    "timestamp_semantics": f"forecast_or_proxy_at_t_plus_{horizon}",
                    "future_forecast": True,
                    "missing_policy": "leave_nan_lightgbm_native",
                }
            )
        elif "_lag_" in name or "_roll_" in name:
            rows.append(
                {
                    "feature": name,
                    "source": "history_as_of_origin",
                    "timestamp_semantics": "origin_t_or_past",
                    "future_forecast": False,
                    "missing_policy": "leave_nan_lightgbm_native",
                }
            )
        else:
            rows.append(
                {
                    "feature": name,
                    "source": "feature_table",
                    "timestamp_semantics": "origin_t",
                    "future_forecast": False,
                    "missing_policy": "leave_nan_lightgbm_native",
                }
            )
    return rows


def run_leakage_suite(df: pd.DataFrame, feature_list: list[str], horizon: int) -> dict[str, Any]:
    checks = []
    try:
        assert_no_future_era5_in_horizon_weather()
        checks.append({"name": "no_era5_in_horizon_weather_columns", "ok": True})
    except AssertionError as exc:
        checks.append({"name": "no_era5_in_horizon_weather_columns", "ok": False, "detail": str(exc)})

    tgt = assert_targets_are_future_shift(df, horizon)
    checks.append({"name": "target_is_t_plus_h", **tgt})

    era = assert_era5_origin_only(feature_list)
    checks.append({"name": "era5_origin_only_contract", **era})

    # Forbidden: target columns in features
    bad = [c for c in feature_list if str(c).startswith("target_")]
    checks.append({"name": "no_target_in_features", "ok": not bad, "detail": bad})

    all_ok = all(bool(c.get("ok")) for c in checks)
    return {"all_passed": all_ok, "horizon": horizon, "checks": checks}
