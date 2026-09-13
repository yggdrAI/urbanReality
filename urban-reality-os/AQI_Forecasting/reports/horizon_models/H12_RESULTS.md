# H12 Horizon Candidate Results

**Candidate:** `models/trained/horizon_candidates/h12/`
**Production untouched:** `models/trained/lightgbm_h12.joblib`

## Fair test comparison

- Baseline MAE: 49.55287603052496
- Candidate MAE: 45.87419596283155
- MAE improvement %: 7.423746838482831
- Baseline RMSE: 67.82717034247827
- Candidate RMSE: 63.6832009847302
- RMSE improvement %: 6.109600823422257
- High-AQI F1 baseline→candidate: 0.908435403592296 → 0.9106403270957886
- N: 207905

**Recommend promote:** True
**Reason:** test MAE improvement 7.423746838482831% ; high_aqi_ok=True; leakage=True
**Leakage:** True
**Feature groups:** {"weather": 46.4, "pollution": 25.41, "temporal": 18.85, "spatial": 9.34}

```bash
python scripts/promote_horizon_candidate.py --horizon 12 --i-approve-promote --dry-run
```
