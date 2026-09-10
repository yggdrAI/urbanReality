# Multi-factor modelling

This document describes external and derived factors beyond historical pollutants
and basic weather. Every factor has an availability status in
`config/factor_availability.yaml` and `reports/factor_availability.html`.

Statuses: **AVAILABLE** | **PARTIALLY_AVAILABLE** | **PROXY** | **UNAVAILABLE**

Missing sources never become random numbers. The pipeline uses zeros + coverage
flags, documented proxies, or skips the factor.

---

## 1. Stubble / crop-residue burning

| Field | Detail |
| --- | --- |
| Source | NASA FIRMS Area API (VIIRS / MODIS) |
| URL | https://firms.modaps.eosdis.nasa.gov/api/area/ |
| Auth | `NASA_FIRMS_MAP_KEY` |
| Status | PARTIALLY_AVAILABLE |

Features (when detections exist):

- `fire_count_{25,50,100,200}km_24h`, FRP sums
- lookbacks 6/12/24/48/72 h within 200 km
- `upwind_fire_count_200km_24h`, `upwind_fire_frp_weighted_24h`
- `fire_influence_index` (distance × time × upwind × wind soft factor)
- `hours_since_nearest_fire`, `firms_coverage_flag`

**`firms_coverage_flag` semantics (important):**

| Flag | Meaning |
| --- | --- |
| `1` | Timestamp falls inside a known FIRMS coverage window (see `data/raw/fires/firms_coverage.json`). Zero fire counts mean **no detections** in the bbox/radius lookback for that hour. |
| `0` | FIRMS was **not ingested** for that station-hour. Zero counts mean **unknown**, not observed-zero. |

Coverage is **not** set merely because any fire row exists for a station. Windows are written at download time (stubble season 1 Oct–30 Nov IST per year) or inferred from `season_year`.

Weighting does **not** treat every fire equally. Download:

```bash
python -m src.download.download_firms --years 2017 2018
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
