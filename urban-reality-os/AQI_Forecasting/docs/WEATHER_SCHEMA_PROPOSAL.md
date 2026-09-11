# Weather schema update (applied in code; retrain still required)

**Status:** Yearly interim weather is wired into preprocessing; horizon-aligned training is the default config. **On-disk models are not yet retrained** under this protocol — do not claim operational 72h skill until a deliberate rebuild + evaluate.

## What changed

1. **Preprocessing** prefers `data/interim/weather/weather_ncr_YYYY.parquet` over `open_meteo_ncr.parquet` (`weather.prefer_yearly_interim: true`).
2. **Greater Noida** joins the **Noida** weather grid (`weather_grid_fallback=noida`).
3. **Training alignment** default: `weather.training_alignment: target_horizon` — for each direct horizon *h*, contemporaneous weather + calendar are taken from *t+h* (archive as forecast proxy), matching serving’s target-hour injection. Implemented in `src/weather_horizon.py` and applied inside `src/train._xy` (evaluate / ablation / tune / walk-forward inherit it).

## Honesty

- Yearly files remain **historical_observation** (reanalysis/archive), not archived forecast runs.
- `target_horizon` uses observed weather at *t+h* as a **proxy** for the forecast that serving injects — better train/serve consistency than origin-only weather, but still optimistic vs true as-of forecasts.
- True `historical_forecast` training still needs Previous Runs / Historical Forecast APIs when they overlap the pollution archive.

## Rebuild order (when ready)

```bash
python -m src.preprocessing
python -m src.feature_engineering
python -m src.train
python -m src.evaluate
```

Do not skip documenting `registry.fit_protocol.weather_training_alignment` after retrain.
