# Delhi NCR 72-hour AQI forecasting — technical report

**Region:** Delhi, Noida, Greater Noida, Ghaziabad, Gurugram, Faridabad  
**Target:** Hourly Indian National AQI, horizons 1–72 hours  
**Timezone:** Asia/Kolkata  

This report describes the system. It does **not** invent accuracy figures. After `python -m src.pipeline`, copy numbers from `reports/model_comparison.csv` into the results section.

---

## 1. Problem

Delhi NCR air quality is a multi-station, strongly seasonal process (winter stagnation, post-monsoon stubble influence, monsoon scavenging). A useful forecast is hourly for three days, with category labels the public already understands (CPCB NAQI), plus an interval that admits the model is uncertain.

## 2. Data

Training observations come from the local file `data/raw/pollution/delhi_ncr_all_stations_2016_2026.csv`:

- 38 stations (list in `config/locations.yaml`)
- Observed span **2016-01-01 to 2019-02-23**, not 2026
- 1,048,575 rows (Excel limit)

Weather for training is Open-Meteo ERA5-based archive at six NCR centroids. Live conditions use the CPCB data.gov.in snapshot when `DATA_GOV_API_KEY` is set. Details and licenses: `docs/DATA_SOURCES.md`.

**Pb** is absent. Official AQI still runs on the remaining pollutants if at least three are present including PM2.5 or PM10.

## 3. AQI

Sub-index \(I_p = \frac{I_{HI}-I_{LO}}{BP_{HI}-BP_{LO}}(C_p-BP_{LO})+I_{LO}\).  
Station AQI = max sub-index, capped at 500. Tests lock the formula.

The hourly target is a **nowcast** against 24-h breakpoints. That is a modelling choice, not a claim that CPCB publishes hourly official AQI that way.

## 4. Features and leakage

Lags and rolling statistics are grouped by station. Rolling windows end at t. Targets are future shifts. Seasonal naive for h=48 uses AQI(t), never AQI(t+24). See `docs/FEATURES.md`.

## 5. Validation

Chronological 70 / 15 / 15 on unique timestamps. Optuna, when enabled, sees only train vs validation. Test is used once in `src/evaluate.py`.

## 6. Models

Baselines plus HGB, Random Forest, XGBoost, LightGBM. Direct multi-horizon models at 1, 6, 12, 24, 48, 72 h; other hours recursive. Uncertainty: 90% conformal residual interval from validation absolute errors.

LSTM is optional. Data volume is sufficient; default stack is tabular trees for speed and SHAP.

## 7. Results (measured, not invented)

Trained on **six stations** (one per NCR city) because the F: volume was full; 38-station training needs roughly 1 GB free. Chronological test window starts **2018-09-04**. Production family selected on **validation** MAE at h=1: **XGBoost**. Test metrics below are from `reports/model_comparison.csv`.

| Horizon | Persistence MAE | Seasonal naive MAE | LightGBM MAE | XGBoost MAE |
| ---: | ---: | ---: | ---: | ---: |
| 1 h | 13.60 | 7.92 | 5.63 | 5.67 |
| 6 h | 61.17 | 8.14 | 5.65 | 5.68 |
| 12 h | 84.02 | 8.27 | 5.76 | 5.78 |
| 24 h | 7.87 | 7.87 | 5.76 | 5.82 |
| 48 h | 8.19 | 8.19 | 5.75 | 5.83 |
| 72 h | 8.41 | 8.41 | 5.79 | 5.86 |

Tree models beat persistence and the 24 h moving average at every listed horizon. They also beat leakage-safe seasonal naive, but **the gap is small and almost constant from 1 h to 72 h**. That pattern is not typical of real, noisy CAAQMS series, where 72 h error is much larger than 1 h error. It matches the data-quality finding that the bundled file is complete, truncated, and likely pre-filled. **Do not quote these MAE values as operational Delhi forecast skill.**

SHAP on the 1 h XGBoost model (400 validation rows) ranks NO2, CO, O3 lags, and hour-of-day highest. That is an association in this file, not a causal source apportionment.

Figures: `reports/figures/`. Explainability JSON: `reports/explainability/global_importance.json`.

## 7b. Multi-factor ablation (measured)

FIRMS VIIRS detections for **Oct–Nov 2018** were downloaded (78,675 nominal/high-confidence rows). Traffic / industry / construction enter as **PROXY** features only.

Ablation (HistGradientBoosting, validation mean MAE across 1–72 h):

| Set | Mean valid MAE | Winner? |
| --- | ---: | --- |
| C: + regional transport + dispersion | 8.102 | **Yes** |
| D: + fires + traffic/industry/construction/dust proxies | 8.104 | |
| A: pollution only | 8.108 | |
| B: + weather | 8.123 | |

**More features were not better.** Model C won on validation. Full table: `reports/ablation_comparison.csv`.

Production XGBoost group importance (`reports/explainability/group_importance.json`) — **predictive shares, not causation**:

- Pollution ~84.6%
- Temporal ~9.4%
- Weather ~1.9%
- Regional transport ~1.8%
- Traffic PROXY ~0.3%
- Stubble (FIRMS) ~0.0% on this split (fires only overlap late-2018; most of the train window has `firms_coverage` with zero detections outside Oct–Nov 2018)

Language required in reports/dashboard: “Traffic-related features contributed X% of predictive feature importance,” never “traffic causes X% of AQI.”


## 9. Limitations

- Training file is truncated and meteorologically implausible; Open-Meteo is required for serious weather features.
- No 2019–2026 labels in-repo, so the model has not been tested on COVID-era or recent winters.
- Conformal coverage is for the validation regime, not a promise for 2026 operations.
- Station IDs in the CSV will not match live CPCB names one-for-one.
- Direct models currently score origin-time features; they do not ingest a full 72-hour weather-forecast tensor.

## 10. Reproducibility

```text
python -m venv .venv
pip install -r requirements.txt
pytest -q
python -m src.pipeline --fast
python -m api.app
streamlit run dashboard/app.py
```

Random seed: `project.random_seed` in `config/config.yaml` (42).
