"""End-to-end pipeline and scheduled retraining entrypoint."""

from __future__ import annotations

import argparse

from src.config import load_config, resolve_path
from src.utils import setup_logging

LOGGER = setup_logging("pipeline")


def run_pipeline(fast: bool = False, skip_weather: bool = False, skip_tune: bool = True, skip_ablation: bool = False) -> None:
    from src.data_collection import collect_weather_for_training, load_historical_pollution
    from src.data_validation import run_validation
    from src.evaluate import evaluate_test
    from src.explainability import explain
    from src.feature_engineering import build_feature_table
    from src.forecast import generate_forecasts
    from src.models_lstm import train_lstm_if_enabled
    from src.preprocessing import build_processed_dataset
    from src.scenarios import run_scenarios
    from src.train import train_models
    from src.visualize import write_report_figures

    cfg = load_config()
    pollution = load_historical_pollution()
    if not skip_weather:
        try:
            collect_weather_for_training(pollution)
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Weather download failed (%s). Continuing with bundled meteorology.", exc)

    # Optional FIRMS stubble-season download (PARTIALLY_AVAILABLE if incomplete)
    if cfg.get("factors", {}).get("download_firms_on_pipeline", False):
        firms_path = resolve_path("data/raw/fires/firms_stubble_seasons.parquet")
        if firms_path.exists():
            LOGGER.info("Reusing existing FIRMS file %s", firms_path)
        else:
            try:
                from src.factors.fires import download_stubble_season_fires

                years = cfg.get("factors", {}).get("firms_years") or [2018]
                download_stubble_season_fires(years=list(years))
            except Exception as exc:  # noqa: BLE001
                LOGGER.warning("FIRMS download failed (%s). Fire features will be zeros/coverage_flag=0.", exc)

    processed = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
    if processed.exists() and skip_weather:
        LOGGER.info("Reusing existing processed hourly table")
    else:
        run_validation(pollution)
        build_processed_dataset()
    fast_stations = cfg["models"].get("fast_stations") if fast else None
    build_feature_table(station_ids=fast_stations)
    train_models(fast=False if fast_stations else fast)
    if not skip_tune:
        from src.tune import tune_lightgbm

        tune_lightgbm()
    evaluate_test()
    try:
        from src.walk_forward import run_walk_forward

        run_walk_forward()
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Walk-forward skipped: %s", exc)
    try:
        from src.error_analysis import run_error_analysis

        run_error_analysis()
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Error analysis skipped: %s", exc)
    if cfg.get("ablation", {}).get("enabled", True) and not skip_ablation:
        from src.ablation import run_ablation

        run_ablation()
    explain()
    try:
        run_scenarios(station_id=(fast_stations or ["DEL_AV"])[0])
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Scenario module skipped: %s", exc)
    generate_forecasts()
    train_lstm_if_enabled()
    write_report_figures()
    LOGGER.info("Pipeline complete.")


def retrain() -> None:
    """Train a candidate and promote only if validation MAE improves.

    Never replaces a good production family merely because training finished.
    Writes reports/promotion_decision.json. INTERIM data role is recorded on the decision.
    """
    from src.config import resolve_path
    from src.promotion import apply_promotion
    from src.train import train_models
    from src.utils import load_json

    cfg = load_config()
    registry_path = resolve_path(cfg["paths"]["models_dir"]) / "registry" / "registry.json"
    previous = load_json(registry_path) if registry_path.exists() else None
    candidate = train_models(fast=False)
    apply_promotion(previous, candidate, registry_path=registry_path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Delhi NCR AQI pipeline")
    parser.add_argument("--fast", action="store_true", help="Train on a 6-station subset")
    parser.add_argument("--skip-weather", action="store_true")
    parser.add_argument("--skip-ablation", action="store_true")
    parser.add_argument("--tune", action="store_true")
    parser.add_argument("--retrain", action="store_true")
    args = parser.parse_args()
    if args.retrain:
        retrain()
    else:
        run_pipeline(
            fast=args.fast,
            skip_weather=args.skip_weather,
            skip_tune=not args.tune,
            skip_ablation=args.skip_ablation,
        )
