# Multi-factor modelling

This document describes external and derived factors beyond historical pollutants
and basic weather. Every factor has an availability status in
`config/factor_availability.yaml` and `reports/factor_availability.html`.

Statuses: **AVAILABLE** | **PARTIALLY_AVAILABLE** | **PROXY** | **UNAVAILABLE**

Missing sources never become random numbers. The pipeline uses zeros + coverage
flags, documented proxies, or skips the factor.

---

## 1. FIRMS active-fire detections (stubble / crop-residue *influence* is derived)

| Field | Detail |
| --- | --- |
| Source | NASA FIRMS VIIRS-SNPP India annual CSVs → North-India interim parquet |
| Raw (untouched) | `data/raw/fires/viirs-snpp_YYYY_India.csv` |
| Interim | `data/interim/fires/firms_north_india_YYYY.parquet` (2016–2024) |
| Coverage manifest | `data/interim/fires/firms_coverage_manifest.csv` |
| Status | PARTIALLY_AVAILABLE |
| Naming | **FIRMS active-fire detections** — not labelled as confirmed crop-residue burning |

Features (when detections exist):

- `fire_count_{25,50,100,200,500}km_24h`, FRP sums
- lookbacks 6/12/24/48/72 h within 500 km (legacy 200 km lookback columns retained)
- `upwind_fire_count_{200,500}km_24h`, weighted FRP (distance × wind × time-decay)
- `fire_frp_dist_wind_time_weighted_500km_24h`, `fire_influence_index`
- `hours_since_nearest_fire`, `firms_coverage_flag`

**Confidence:** no threshold at interim filter or default feature load (`CONFIDENCE_THRESHOLD = None`). `confidence` and `type` are preserved.

**`firms_coverage_flag` semantics (important):**

| Flag | Meaning |
| --- | --- |
| `1` | Station-hour is inside a **successful** raw-file **date span** *and* the station is within ``source_radius_km`` (500 km) of that file’s **ingest bbox** (`firms_coverage_manifest.csv`). Zero fire counts mean **no detections** in the radius lookback. |
| `0` | Uncovered time **or** station outside the ingest bbox/radius. Zero counts mean **unknown**, not observed-zero. |

Coverage is **not** set merely because any fire row exists for a station.

North-India interim bbox: lon 72–82, lat 24.5–34 (Delhi-NCR + upwind Punjab/Haryana/UP/Rajasthan/Himalaya fringe). Timestamps: `acq_date`+`acq_time` as **UTC**.

Weighting does **not** treat every fire equally. Rebuild interim (does not touch raw CSVs):

```bash
python scripts/prepare_firms_north_india.py
```

If FIRMS detections are missing entirely and no coverage manifest exists, counts
are 0 with `firms_coverage_flag=0`; calendar `is_stubble_season` /
`stubble_season_proxy` remain.

---

## 2. Traffic

| Status | PROXY |
| --- | --- |
| Why | No historical Delhi traffic-volume API is ingested |

Features are named `*_proxy`: rush-hour indicators, weekday/weekend intensity,
`road_density_proxy` from `data/external/road_density_proxy.yaml`, and
traffic × wind / humidity / PBL interactions.

---

## 3. Industry

| Status | PROXY |
| File | `data/external/industrial_sites.yaml` |

Distance to nearest documented industrial cluster, density within 25/50 km,
upwind industrial influence. **Not** stack emission rates.

---

## 4. Construction

| Status | PROXY |
| File | `data/external/construction_corridors.yaml` |

Corridor proximity / density / upwind / dry-season interaction.

---

## 5. Dust / road–soil

| Status | PARTIALLY_AVAILABLE (meteo-derived); satellite AOD UNAVAILABLE |

`days_since_rain`, `dry_spell_days`, `dust_risk_proxy`, wind×dry interactions.

---

## 6. Regional transport

| Status | AVAILABLE (from co-temporal neighbour stations) |

`neighbor_aqi_idw`, `upwind_aqi` / `upwind_pm25` / `upwind_pm10`,
`pollution_gradient_neighbor`. Upwind uses wind direction + station bearings.

---

## 7. Atmospheric dispersion

| Status | PARTIALLY_AVAILABLE |

Uses `pbl_height` when present, wind, cloud cover. Builds stagnation /
strong-dispersion / night inversion proxies.

---

## 8. Satellite aerosol

| Status | UNAVAILABLE in default pipeline |

Documented (e.g. MODIS AOD) but not downloaded (storage / lag). Do not invent AOD.

---

## 9–10. Temporal + interactions

Winter / monsoon / post-monsoon / stubble / wheat-burning season flags; Diwali /
Holi windows from `data/external/holiday_proxy.yaml` (PROXY). Interactions such
as `pm25_x_humidity`, `fire_x_wind_speed`, `regional_x_wind`, etc.

---

## 11. Group importance

`python -m src.explainability` writes
`reports/explainability/group_importance.json` with **predictive** shares from
the trained model. Dashboard and API expose them with anti-causation language.

---

## 12. MODEL SCENARIOS

`python -m src.scenarios --station DEL_AV` and `POST /scenarios`.

Clearly labelled counterfactual model scores after scaling knobs
(traffic proxy, fires, wind, rain, industry proxy). **Not causal.**

---

## 13. Ablation A–D (required)

| Model | Contents |
| --- | --- |
| A | Pollution + basic temporal |
| B | A + weather |
| C | B + regional transport + dispersion |
| D | C + fires + traffic + industry + construction + dust + interactions |

```bash
python -m src.ablation
```

Winner = lowest **mean validation MAE** across horizons. Test metrics are
reported but not used for selection. Results: `reports/ablation_comparison.csv`.
