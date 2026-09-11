# Modeling

## Target

Hourly Indian NAQI (0–500, CPCB breakpoints) at each station, for horizons 1…72 hours.

## Split

Time-ordered, **not** shuffled.

1. Sort unique timestamps.
2. Oldest 70% → train.
3. Next 15% → validation (model selection, Optuna, conformal residuals).
4. Latest 15% → test (reported once in `reports/model_comparison.csv`).

Walk-forward evaluation (`python -m src.walk_forward` or `python run_pipeline.py --stage walk_forward`)
retrains a compact HistGradientBoosting model **per fold** for reporting only and writes
`reports/walk_forward.csv`. It does **not** overwrite production `models/trained/*` or pick
the production family (that remains chronological valid MAE). All metrics are labelled
`DEVELOPMENT_INTERIM`.

## Baselines

| Name | Rule | Leakage-safe? |
| --- | --- | --- |
| Persistence | AQI(t+h) = AQI(t) | Yes |
| Seasonal naive | AQI(t+h) = AQI(t + h − 24⌈h/24⌉) | Yes. The prompt’s `AQI(t+h)=AQI(t+h-24)` would leak for h < 24. |
| Moving average | Mean of last 24 hours at origin | Yes |

ML models must beat these on the **test** split to be considered useful. Check the CSV; do not assume they do.

## Learners

Enabled by default:

- Persistence / seasonal naive / moving average
- HistGradientBoosting (sklearn)
- Random Forest (subsampled to 120k rows when the matrix is huge)
- XGBoost
- LightGBM

Optional:

- CatBoost if installed
- LSTM (`models.train_lstm: true`) — implemented in `src/models_lstm.py`

### LSTM decision

The training file has ~27,594 hourly steps per station (about 3.1 years). That **is** enough data to train a sequence model. LSTM is still **off by default** because:

- Features are already explicit lags/rollings; trees on that table are the standard competitive approach.
- 72-step recursive LSTM training on CPU is slow and harder to explain in a viva than SHAP on LightGBM.
- Turning it on is a config flag plus `torch`, not a missing capability.

## Direct vs recursive

**Direct.** A separate model for h ∈ {1, 6, 12, 24, 48, 72}. No error accumulation at those hours. Cost: six models. Cannot see its own intermediate predictions.

**Recursive.** The h=1 model fills non-direct hours. Each recursive step advances `aqi` **and** `aqi_lag_*` / `aqi_roll_*` from the growing prediction history (`src/recursive_features.py`). Calendar features update every hour even if forecast weather is missing. Errors still compound; conformal intervals use train-only residual quantiles on validation.

The dashboard 72-hour curve uses **direct values where a model exists** and recursive fill-in otherwise.

## Pollutant-first pathway (experiment)

`python -m src.pollutant_pathway` compares:

1. **direct_aqi** — predict AQI(t+h) from features at t  
2. **pollutant_then_aqi** — predict PM2.5/PM10 (t+h), then CPCB AQI; other pollutants fall back to origin-time values

On the INTERIM extract, pathway (2) won validation MAE (`reports/pathway_selection.json`). Production registry is **not** auto-switched until a longer archive + explicit promotion.

## Ensemble

`python -m src.ensemble` fits non-negative weights on **validation** predictions (XGBoost + LightGBM + HGB).  
Promotion requires better **test** h=1 MAE than the best single model. Latest run: **not promoted** (weights collapsed to XGBoost; no test improvement). See `reports/ensemble_selection.json`.

## Uncertainty

Method: **split conformal residuals** on the validation set, from a **train-only** refit
(`forecast.conformal_width` clones the production estimator, fits `split.train`, scores `split.valid`).

For each direct horizon, `q = quantile(|y − ŷ|, 0.90)`. The reported interval is

`[clip(ŷ − q, 0), clip(ŷ + q, 500)]`.

This is not a calibrated Bayesian posterior. Coverage is target 90% **on data similar to the validation window** (late 2018 / early 2019 in this file). It will not automatically hold in a different climate year.

**Fit protocol (train / ablation / pathway):** fit on train only; select on validation; report test once. Matches `tune.py`. Do not concat train+valid before scoring valid.

Quantile LightGBM is configured as a future option (`uncertainty.quantiles`) but the default deployed interval is conformal.

## Hyperparameters

`python -m src.tune` (or `python run_pipeline.py --stage tune --trials N`) runs Optuna on
**train vs validation**, horizon = 1, for LightGBM and XGBoost. The test set is never used.
Best params are written to `models/best_params.json` with `data_role=DEVELOPMENT_INTERIM`.
Default full pipeline skips tuning (`--tune` to enable).

Tuned params are **not** automatically applied to production models until an explicit retrain
after a longer validated archive is available.

## Error analysis

`python -m src.error_analysis` scores the production family on the chronological **test**
split and writes `reports/error_analysis.csv` (and a detail CSV) by:

- forecast horizon
- season
- AQI category
- severe vs below-severe episode
- weather regime (rain / high wind / stagnation / moderate)
- FIRMS coverage / fire activity

Do not treat these MAE values as final operational skill.

## Pipeline CLI

```bash
python run_pipeline.py --fast --skip-weather
python run_pipeline.py --stage walk_forward --stage error_analysis
python run_pipeline.py --stage tune --trials 12
```

## Registry

`models/registry/registry.json` stores family, horizon, valid metrics, feature list, and artifact path. Retraining (`python -m src.pipeline --retrain`) keeps the previous production family if the new valid MAE is worse.

## Known optimistic bias

Training uses **reanalysis weather at time t**, not the weather forecast that would have been available at t in 2017. Operational forecasts will be noisier. Intervals partly absorb that, but a paper should not claim operational MAE equals test MAE in this repo.
