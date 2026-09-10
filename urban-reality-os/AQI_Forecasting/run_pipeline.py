#!/usr/bin/env python
"""Root entrypoint for the Delhi NCR AQI forecasting pipeline.

Examples:
  python run_pipeline.py --fast --skip-weather
  python run_pipeline.py --stage evaluate
  python run_pipeline.py --stage walk_forward --stage error_analysis
  python run_pipeline.py --tune --trials 8
"""

from __future__ import annotations

import argparse
import sys

from src.utils import setup_logging

LOGGER = setup_logging("run_pipeline")

STAGES = [
    "ingest",
    "validate",
    "preprocess",
    "features",
    "train",
    "tune",
    "evaluate",
    "walk_forward",
    "error_analysis",
    "ablation",
    "explain",
    "scenarios",
    "forecast",
    "figures",
    "pathway",
    "ensemble",
    "forecast_aware_probe",
    "phase36_smoke",
]


def _run_stage(name: str, *, fast: bool, skip_weather: bool, trials: int | None) -> None:
    from src.config import load_config, resolve_path

    cfg = load_config()
    LOGGER.info("=== stage: %s ===", name)

    if name == "ingest":
        from src.data_collection import collect_weather_for_training, load_historical_pollution

        pollution = load_historical_pollution()
        if not skip_weather:
            try:
                collect_weather_for_training(pollution)
            except Exception as exc:  # noqa: BLE001
                LOGGER.warning("Weather download failed: %s", exc)
        if cfg.get("factors", {}).get("download_firms_on_pipeline", False):
            firms_path = resolve_path("data/raw/fires/firms_stubble_seasons.parquet")
            if not firms_path.exists():
                try:
                    from src.factors.fires import download_stubble_season_fires

                    download_stubble_season_fires(years=list(cfg.get("factors", {}).get("firms_years") or [2018]))
                except Exception as exc:  # noqa: BLE001
                    LOGGER.warning("FIRMS download failed: %s", exc)
        return

    if name == "validate":
        from src.data_collection import load_historical_pollution
        from src.data_validation import run_validation

        run_validation(load_historical_pollution())
        return

    if name == "preprocess":
        from src.preprocessing import build_processed_dataset

        build_processed_dataset()
        return

    if name == "features":
        from src.feature_engineering import build_feature_table

        fast_stations = cfg["models"].get("fast_stations") if fast else None
        build_feature_table(station_ids=fast_stations)
        return

    if name == "train":
        from src.train import train_models

        train_models(fast=fast)
        return

    if name == "tune":
        from src.tune import tune_models

        tune_models(n_trials=trials)
        return

    if name == "evaluate":
        from src.evaluate import evaluate_test

        evaluate_test()
        return

    if name == "walk_forward":
        from src.walk_forward import run_walk_forward

        run_walk_forward()
        return

    if name == "error_analysis":
        from src.error_analysis import run_error_analysis

        run_error_analysis()
        return

    if name == "ablation":
        from src.ablation import run_ablation

        run_ablation()
        return

    if name == "explain":
        from src.explainability import explain

        explain()
        return

    if name == "scenarios":
        from src.scenarios import run_scenarios

        stations = cfg["models"].get("fast_stations") or ["DEL_AV"]
        run_scenarios(station_id=stations[0])
        return

    if name == "forecast":
        from src.forecast import generate_forecasts

        generate_forecasts()
        return

    if name == "figures":
        from src.visualize import write_report_figures

        write_report_figures()
        return

    if name == "pathway":
        from src.pollutant_pathway import run_pathway_comparison

        run_pathway_comparison()
        return

    if name == "ensemble":
        from src.ensemble import evaluate_ensemble

        evaluate_ensemble()
        return

    if name == "forecast_aware_probe":
        from src.weather_historical_forecast import probe_forecast_aware_availability

        probe_forecast_aware_availability()
        return

    if name == "phase36_smoke":
        from scripts.phase36_smoke import run_smoke

        payload = run_smoke()
        LOGGER.info("phase36_smoke ok=%s", payload.get("ok"))
        if not payload.get("ok"):
            missing = [c["path"] for c in payload.get("checks", []) if not c.get("exists")]
            raise RuntimeError(f"Phase36 smoke failed; missing: {missing}")
        return

    raise ValueError(f"Unknown stage: {name}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Delhi NCR AQI reproducible pipeline")
    parser.add_argument("--fast", action="store_true", help="Use 6-station subset where applicable")
    parser.add_argument("--skip-weather", action="store_true")
    parser.add_argument("--tune", action="store_true", help="Include Optuna tune stage in full run")
    parser.add_argument("--trials", type=int, default=None, help="Optuna trials (train/valid only)")
    parser.add_argument(
        "--stage",
        action="append",
        choices=STAGES,
        help="Run only these stages (repeatable). Default: full pipeline.",
    )
    parser.add_argument("--skip-ablation", action="store_true")
    parser.add_argument("--retrain", action="store_true", help="Candidate retrain with promotion gate")
    args = parser.parse_args(argv)

    if args.retrain:
        from src.pipeline import retrain

        retrain()
        return 0

    if args.stage:
        for stage in args.stage:
            if stage == "ablation" and args.skip_ablation:
                continue
            _run_stage(stage, fast=args.fast, skip_weather=args.skip_weather, trials=args.trials)
        LOGGER.info("Selected stages complete.")
        return 0

    # Full pipeline via existing module, then always run walk-forward + error analysis
    from src.pipeline import run_pipeline

    run_pipeline(
        fast=args.fast,
        skip_weather=args.skip_weather,
        skip_tune=not args.tune,
        skip_ablation=args.skip_ablation,
    )
    _run_stage("walk_forward", fast=args.fast, skip_weather=args.skip_weather, trials=args.trials)
    _run_stage("error_analysis", fast=args.fast, skip_weather=args.skip_weather, trials=args.trials)
    LOGGER.info("Full pipeline + walk-forward + error analysis complete.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
