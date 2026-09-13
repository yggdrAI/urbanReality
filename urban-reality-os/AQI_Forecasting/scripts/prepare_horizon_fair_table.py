"""Build a float32 ERA5-covered fair table for horizon experiments (one-time)."""

from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import load_config, resolve_path  # noqa: E402
from src.era5.experiment import filter_experiment_window  # noqa: E402
from src.era5.join import era5_station_hourly_path  # noqa: E402
from src.utils import ensure_ist, save_json, setup_logging  # noqa: E402

LOGGER = setup_logging("prepare_horizon_fair_table")
OUT = "data/processed/era5/horizon_fair_table.parquet"


def main() -> None:
    cfg = load_config()
    model_path = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"
    out = resolve_path(OUT)
    out.parent.mkdir(parents=True, exist_ok=True)

    LOGGER.info("Reading %s …", model_path)
    df = pd.read_parquet(model_path)
    df["timestamp"] = ensure_ist(df["timestamp"]).dt.floor("h")
    n0 = len(df)
    df = filter_experiment_window(df)
    legacy = [c for c in df.columns if str(c).startswith("era5_")]
    if legacy:
        df = df.drop(columns=legacy, errors="ignore")

    era = pd.read_parquet(era5_station_hourly_path())
    era["timestamp"] = ensure_ist(era["timestamp"]).dt.floor("h")
    era = era.drop_duplicates(["station_id", "timestamp"], keep="last")
    df = df.merge(era, on=["station_id", "timestamp"], how="left")
    if "era5_archive_coverage_flag" not in df.columns:
        df["era5_archive_coverage_flag"] = df["era5_temperature"].notna().astype("float32")
    before = len(df)
    df = df[df["era5_archive_coverage_flag"].fillna(0) > 0.5].copy()

    # Downcast floats to save RAM for training
    for c in df.select_dtypes(include=["float64"]).columns:
        df[c] = df[c].astype("float32")
    for c in df.select_dtypes(include=["int64"]).columns:
        if c not in ("source_year",):
            try:
                df[c] = pd.to_numeric(df[c], downcast="integer")
            except Exception:  # noqa: BLE001
                pass

    df.to_parquet(out, index=False)
    meta = {
        "path": str(out),
        "n_model_table": n0,
        "n_before_coverage": before,
        "n_fair": int(len(df)),
        "n_stations": int(df["station_id"].nunique()),
        "timestamp_min": str(df["timestamp"].min()),
        "timestamp_max": str(df["timestamp"].max()),
        "n_columns": int(df.shape[1]),
        "weather_future_mode": "observed_at_target_as_forecast_proxy",
        "weather_future_note": (
            "No historical_forecast parquet; same observed→t+h proxy as production "
            "(weather.training_alignment=target_horizon)."
        ),
    }
    save_json(meta, resolve_path("reports/horizon_models/fair_table_meta.json"))
    LOGGER.info("Wrote %s rows=%s cols=%s", out, f"{len(df):,}", df.shape[1])
    print(meta)


if __name__ == "__main__":
    main()
