# Weather modes

The system distinguishes three weather input modes. Do not conflate them.

| Mode | Code constant | Meaning |
| --- | --- | --- |
| Historical observation | `historical_observation` | Archive / reanalysis at time *t* (yearly interim CSVs preferred; else Open-Meteo archive). |
| Historical weather forecast | `historical_forecast` | As-of forecasts available at *t* (Open-Meteo Previous Runs / Historical Forecast). **Not yet used for training** (no overlap with INTERIM pollution →2019-02-23). |
| Current weather forecast | `current_forecast` | Live Open-Meteo forecast at inference. |

## Training vs serving alignment

| Setting (`weather.training_alignment`) | Training weather columns | Serving |
| --- | --- | --- |
| `origin` (legacy) | Weather at origin *t* | Forecast injected at *t+h* → **mismatch** |
| `target_horizon` (**default**) | Archive weather at *t+h* + calendar at *t+h* (`src/weather_horizon.py`) | Forecast at *t+h* → **aligned protocol** (still observation proxy, not true historical forecast) |

**Do not claim operational 72h skill** until models are retrained with `target_horizon` (and ideally true historical forecasts when available) and re-evaluated.

## Inference (production serving)

`src/forecast.py` injects forecast weather into the **same contemporaneous weather columns** used in the training feature schema (`temperature`, `humidity`, `wind_speed`, `wind_direction`, `pressure`, `precipitation`, …) via `src/weather_modes.apply_forecast_weather_to_features`.

For each forecast hour *h*:

1. Start from the origin feature row (pollution lags/rolls remain as-of origin).
2. Match Open-Meteo forecast at target timestamp *t+h* (exact hour, else nearest within 90 minutes).
3. Overwrite schema weather columns; refresh deterministic calendar fields for *t+h*; recompute weather-dependent interactions present on the row.
4. Run the model.
5. Emit `weather_input_mode`, `weather_forecast_applied`, and `weather_forecast_timestamp` on each forecast row.

If the forecast API fails or no hour matches, origin weather is kept and `weather_input_mode=unavailable` (no fabricated meteorology).

## INTERIM honesty

Models currently on disk were trained with **historical_observation** weather at origin *t*, not forecast weather at *t+h*. Serving is forecast-aware so operational inputs are not silently ignored; **do not claim final 72-hour operational skill** until forecast-aware (or longer-archive) retraining and validation are complete.

## Historical forecast APIs (as-of forecasts)

| API | Typical coverage | Overlap with INTERIM pollution (→2019-02-23)? |
| --- | --- | --- |
| Open-Meteo Previous Runs | ~2024+ | **No** |
| Open-Meteo Historical Forecast | ~2021+ | **No** |

Probe (writes `reports/forecast_aware_weather_status.json`):

```bash
python -m src.weather_historical_forecast
# or
python run_pipeline.py --stage forecast_aware_probe
```

When a post-2021 Delhi-NCR hourly archive is supplied, use these APIs to train/evaluate
`Model_fc` with `historical_forecast` covariates. Until then, forecast-aware **training**
remains UNAVAILABLE for this extract; inference still uses `current_forecast`.

See also: `docs/UPGRADE_PLAN.md` Phase B.
