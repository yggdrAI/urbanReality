# H72 Horizon Candidate Results

**Candidate:** `models/trained/horizon_candidates/h72/`
**Production untouched:** `models/trained/lightgbm_h72.joblib`

## Fair test comparison

- Baseline MAE: 59.07937312420913
- Candidate MAE: 59.88046171383535
- MAE improvement %: -1.3559530971021099
- Baseline RMSE: 79.92620540826627
- Candidate RMSE: 79.63525320611795
- RMSE improvement %: 0.36402604209986306
- High-AQI F1 baseline→candidate: 0.8929929524985628 → 0.8943041993444424
- N: 205979

**Recommend promote:** False
**Reason:** test MAE improvement -1.3559530971021099% ; high_aqi_ok=True; leakage=True
**Leakage:** True
**Feature groups:** {"weather": 30.1, "pollution": 24.2, "temporal": 20.35, "era5": 13.1, "spatial": 7.47, "interactions": 4.78}

```bash
python scripts/promote_horizon_candidate.py --horizon 72 --i-approve-promote --dry-run
```
