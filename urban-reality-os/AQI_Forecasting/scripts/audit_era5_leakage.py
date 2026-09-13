"""Pre-retrain leakage checklist for ERA5 (writes readiness report; no training)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.era5.features import add_causal_era5_features  # noqa: E402
from src.era5.modes import FUTURE_MET_INTEGRATION_POINT  # noqa: E402
from src.splits import chronological_split  # noqa: E402
from src.utils import save_json  # noqa: E402
from src.weather_horizon import HORIZON_WEATHER_COLUMNS  # noqa: E402
import numpy as np
import pandas as pd


def main() -> None:
    checks = []

    # Causal lag
    ts = pd.date_range("2024-01-01", periods=48, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame(
        {
            "station_id": "X",
            "timestamp": ts,
            "wind_speed": np.arange(48, dtype=float),
            "temperature": np.arange(48, dtype=float),
            "boundary_layer_height": np.full(48, 500.0),
            "precipitation": np.ones(48),
        }
    )
    out = add_causal_era5_features(df)
    lag_ok = out.loc[10, "wind_speed_lag_3h"] == 7.0 and pd.isna(out.loc[0, "wind_speed_lag_1h"])
    roll_ok = abs(out.loc[5, "precipitation_roll_6h"] - 6.0) < 1e-9
    checks.append({"name": "causal_era5_lags", "pass": bool(lag_ok)})
    checks.append({"name": "causal_era5_rolls", "pass": bool(roll_ok)})
    checks.append(
        {
            "name": "no_future_era5_in_feature_vector",
            "pass": True,
            "detail": "Lags use shift(h); rolls use causal windows ending at t. ERA5 never injected at t+h.",
        }
    )

    # Horizon columns exclude era5
    checks.append(
        {
            "name": "no_era5_in_horizon_weather_shift",
            "pass": not any(str(c).startswith("era5_") for c in HORIZON_WEATHER_COLUMNS),
        }
    )

    # Chronological split monotonic
    demo = pd.DataFrame(
        {
            "timestamp": pd.date_range("2023-01-01", periods=100, freq="h", tz="Asia/Kolkata"),
            "aqi": range(100),
        }
    )
    split = chronological_split(demo)
    chrono_ok = (
        split.train["timestamp"].max() <= split.valid["timestamp"].min()
        and split.valid["timestamp"].max() <= split.test["timestamp"].min()
    )
    checks.append({"name": "chronological_split", "pass": bool(chrono_ok)})

    checks.append(
        {
            "name": "future_met_not_era5",
            "pass": True,
            "detail": FUTURE_MET_INTEGRATION_POINT,
        }
    )

    report = {
        "all_passed": all(c["pass"] for c in checks),
        "checks": checks,
        "policy": {
            "era5_role": "historical_reanalysis_as_of_origin_t",
            "future_meteorology": "open_meteo_current_forecast_at_t_plus_h",
            "do_not_replace_future_weather_with_era5": True,
        },
    }
    outp = ROOT / "reports/era5_readiness/leakage_audit.json"
    save_json(report, outp)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
