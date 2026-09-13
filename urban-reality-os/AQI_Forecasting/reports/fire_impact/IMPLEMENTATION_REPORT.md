# NASA Fire Impact Layer — Implementation Report

**Date:** 2026-09-13  
**Scope:** NASA satellite fire / crop-residue *estimated influence* layer for Urban Reality AQI map  
**Production LightGBM:** **not retrained**; live NASA fire features **not** injected into production inference

---

## 1. NASA data source used

**NASA FIRMS** Area API  
`https://firms.modaps.eosdis.nasa.gov/api/area/csv/{MAP_KEY}/{SOURCE}/{bbox}/{day_range}`

API key: `NASA_FIRMS_MAP_KEY` (server env only).

## 2. Sensor used

**VIIRS SNPP NRT** + **VIIRS NOAA-20 NRT** (`VIIRS_SNPP_NRT`, `VIIRS_NOAA20_NRT`).

## 3. Resolution

**VIIRS 375 m** active-fire detections.

## 4. API / architecture

Server-side FastAPI (browser never calls NASA):

| Endpoint | Role |
|----------|------|
| `GET /api/v1/nasa-fires` | Normalized detections + clustered GeoJSON |
| `GET /api/v1/nasa-fire-impact` | Station influence, why-panel, transport GeoJSON |
| `GET /api/v1/nasa-aerosol` | OMPS AI or supporting AOD proxy |
| `GET /api/v1/fire-influence-validation` | Station isolation check |

SQLite cache namespace `firms` (TTL 7200s). Frontend via `/aqi-api` proxy.

## 5. Fire fields available

`id`, `latitude`, `longitude`, `acquisitionTime`, `satellite`, `sensor`, `confidence`, `confidence_band`, `frp`, `brightnessTemperature`, `dayNight`, `source=NASA_FIRMS`, plus derived classification.

## 6. Crop-residue classification method

Transparent `potential_crop_residue_score` from agri-region bbox, season (Oct–Nov / Apr–May), confidence, FRP band, 25 km clustering.  
Labels **Potential Crop-Residue Burning** only with sufficient evidence; else **Satellite Fire Detection**.

## 7. Wind transport method

`transport_weight = distance_decay × wind_alignment × wind_speed_factor × log1p(FRP)`  
Labeled **Fire Influence Score** (heuristic — not dispersion).

## 8. Aerosol integration

Optional NASA OMPS AI (`NASA_OMPS_AI_URL`); fallback Open-Meteo CAMS AOD proxy (not AI / not PM2.5 / not AQI).

## 9. Fire influence calculation

Per `station_id`: upwind count, weighted FRP, nearest upwind km, wind alignment, influence score. Stations never mixed.

## 10. Map layers added

Unchanged: Stations, Heatmap.  
New toggles: **NASA FIRE**, **AEROSOL**, **WIND**, **INFLUENCE** (clustered GeoJSON).

## 11. Station-specific validation (live FIRMS)

`scripts/validate_fire_influence_stations.py` → `reports/fire_impact/station_validation.md`

| Station | Upwind | Weighted FRP | Nearest km | Influence |
|---------|-------:|-------------:|-----------:|----------:|
| DEL_DWK | 2 | 0.14 | 177.54 | 0.0609 |
| DEL_LOD | 2 | 0.16 | 162.22 | 0.0702 |
| DEL_BAW | 2 | 0.15 | 176.22 | 0.0701 |
| DEL_AV | 2 | 0.20 | 152.51 | 0.0918 |
| DEL_PB | 2 | 0.17 | 169.79 | 0.0748 |
| DEL_ALI | 2 | 0.16 | 165.99 | 0.0729 |

**Station-specific: True** (6 unique influence scores). Mode: `live_firms`.

## 12. Tests passed

- Python: `tests/test_nasa_fire_impact.py` + `tests/test_fire_offline_experiment.py` → **19 passed**
- Frontend: `aqiFireMapLayers.test.js` → **2 passed**

## 13. Production ML uses live NASA fire features?

**No.** `factors.use_live_nasa_fire_features_in_production: false`.

## 14. Offline validation improvement?

Ran bounded time-based experiment on Oct–Nov rows for the 6 validation stations (40k rows):

| Horizon | Baseline val MAE | Fire-aware val MAE | Improved? |
|---------|-----------------:|-------------------:|:---------:|
| +1h | 19.81 | 20.69 | No |
| +6h | 50.42 | 50.50 | No |
| +12h | 53.95 | 55.82 | No |
| +24h | 55.47 | 55.26 | No* |
| +48h | 63.99 | 62.82 | Yes |
| +72h | 69.26 | 70.05 | No |

\*+24h slightly better but below the 0.5% MAE gain threshold used for “improved”.

**Consistent improvement: False.** Recommendation: **do not** force fire features into production.

Artifacts: `reports/fire_impact/fire_aware_experiment.json|.md`, `temporal_diagnostics.json|.md`.

## 15. Limitations

- FIRMS ≠ confirmed crop-residue burning  
- Fire Influence Score ≠ physical plume model  
- OMPS AI often unavailable (AOD proxy labeled separately)  
- Offline probe is bounded (stubble months / 6 stations) — not a full retrain  
- Correlation diagnostics ≠ causation  
- Production model not retrained in this change set  

---

## How to re-run

```bash
cd urban-reality-os/AQI_Forecasting
python scripts/validate_fire_influence_stations.py
python scripts/fire_temporal_diagnostics.py
python scripts/experiment_fire_aware_offline.py --max-rows 40000
pytest tests/test_nasa_fire_impact.py tests/test_fire_offline_experiment.py -q
```

## Key code paths

| Area | Path |
|------|------|
| Live FIRMS | `src/services/nasa_firms_live.py` |
| OMPS / AOD | `src/services/nasa_omps.py` |
| Influence | `src/factors/fire_impact_live.py` |
| ML gate | `src/factors/fire_ml_features.py` |
| Offline experiment | `scripts/experiment_fire_aware_offline.py` |
| Map layers | `server/src/adapters/aqiFireMapLayers.js`, `AqiMapWorkspace.jsx` |
| Why panel | `AqiIntelligenceHub.jsx` |
