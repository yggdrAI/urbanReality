# H48 Horizon Candidate Results

**Candidate:** `models/trained/horizon_candidates/h48/`
**Production untouched:** `models/trained/lightgbm_h48.joblib`

## Fair test comparison

- Baseline MAE: 55.066552655881175
- Candidate MAE: 55.714026845241975
- MAE improvement %: -1.1758030204050711
- Baseline RMSE: 75.30277511308674
- Candidate RMSE: 75.88443420144236
- RMSE improvement %: -0.7724271615250685
- High-AQI F1 baseline→candidate: 0.8964769601247762 → 0.8957530301316464
- N: 206750

**Recommend promote:** False
**Reason:** test MAE improvement -1.1758030204050711% ; high_aqi_ok=True; leakage=True
**Leakage:** True
**Feature groups:** {"weather": 32.47, "pollution": 22.59, "temporal": 19.66, "era5": 13.29, "spatial": 7.21, "interactions": 4.79}

```bash
python scripts/promote_horizon_candidate.py --horizon 48 --i-approve-promote --dry-run
```
