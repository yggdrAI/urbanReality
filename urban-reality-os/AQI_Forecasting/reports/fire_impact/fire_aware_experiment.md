# Fire-aware offline experiment

Status: **complete**
Consistent improvement: **False**
Improved horizons (val MAE): 48
Production flag enabled: **False**
Rows used: **40000** (stubble_months_oct_nov)
Window: 2021-10-28 05:30:00+00:00 → 2025-11-30 23:30:00+00:00

Do NOT force fire features into production — offline validation did not show clear, consistent validation MAE improvement across horizons.

| Horizon | Baseline MAE (val) | Fire-aware MAE (val) | Baseline MAE (test) | Fire-aware MAE (test) | Val↑ |
|---------|-------------------:|---------------------:|--------------------:|----------------------:|:----:|
| +1h | 19.807 | 20.689 | 19.680 | 22.070 | False |
| +6h | 50.420 | 50.499 | 52.024 | 55.662 | False |
| +12h | 53.946 | 55.817 | 52.472 | 57.897 | False |
| +24h | 55.472 | 55.260 | 52.037 | 54.531 | False |
| +48h | 63.993 | 62.819 | 56.118 | 57.411 | True |
| +72h | 69.264 | 70.051 | 57.747 | 59.253 | False |