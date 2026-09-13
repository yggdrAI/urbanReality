# Horizon Model Comparison (h12 / h48 / h72)

**Production models were NOT modified.**

Dataset rows: 1500209 | Stations: 38
Weather mode: `observed_at_target_as_forecast_proxy`

| Horizon | Baseline MAE | Candidate MAE | MAE Δ% | Baseline RMSE | Candidate RMSE | RMSE Δ% | High-AQI F1 (base→cand) | Recommended |
|---------|--------------|---------------|--------|---------------|----------------|---------|-------------------------|-------------|
| h12 | 49.553 | 45.874 | 7.42 | 67.827 | 63.683 | 6.11 | 0.908→0.911 | horizon_h12 |
| h48 | 55.067 | 55.714 | -1.18 | 75.303 | 75.884 | -0.77 | 0.896→0.896 | production_lightgbm |
| h72 | 59.079 | 59.880 | -1.36 | 79.926 | 79.635 | 0.36 | 0.893→0.894 | production_lightgbm |

## Recommendation summary

- **h12** → `horizon_h12` — test MAE improvement 7.423746838482831% ; high_aqi_ok=True; leakage=True
- **h48** → `production_lightgbm` — test MAE improvement -1.1758030204050711% ; high_aqi_ok=True; leakage=True
- **h72** → `production_lightgbm` — test MAE improvement -1.3559530971021099% ; high_aqi_ok=True; leakage=True

## Ablation winners (validation MAE)

- h12: `C_PT_W_S` valid MAE=38.47745167991054 n_feat=266
- h48: `E_PT_ERA5_W_S` valid MAE=45.184887483906216 n_feat=299
- h72: `D_PT_ERA5_W` valid MAE=47.01613705864205 n_feat=273

## Leakage / artifacts

- Leakage all_passed: {'12': True, '48': True, '72': True}
- Artifacts: `F:\urbanReality\urban-reality-os\AQI_Forecasting\models\trained\horizon_candidates/h{12,48,72}/`

## Promote commands (approval required)

```
python scripts/promote_horizon_candidate.py --horizon 12 --i-approve-promote --dry-run
python scripts/promote_horizon_candidate.py --horizon 48 --i-approve-promote --dry-run
python scripts/promote_horizon_candidate.py --horizon 72 --i-approve-promote --dry-run
```

## STOP

No production overwrite. No registry flip. Awaiting explicit approval.
