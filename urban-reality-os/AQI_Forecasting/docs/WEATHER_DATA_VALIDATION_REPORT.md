# Weather data validation report

**Scope:** Yearly historical weather CSVs in `data/raw/weather/` (2016–2026).
**Raw files:** not overwritten, edited, renamed, deleted, or manually filled.
**Derived outputs:** `data/interim/weather/weather_ncr_YYYY.parquet` only.

## Kind / mode

Treated as **historical observation** (archive / reanalysis-style hourly fields). No metadata in the files proves these are archived forecast runs. **Do not** use future observed/reanalysis weather as if it were a forecast available at prediction time (`weather_input_mode=historical_observation`).

## Timezone

| Step | Method |
| --- | --- |
| Raw `date` | UTC (`+00:00` in source strings) |
| `timestamp_utc` | `pd.to_datetime(date, utc=True)` |
| `timestamp` (join key) | `timestamp_utc.tz_convert('Asia/Kolkata')` for CAAQMS hourly joins |

## Column map (raw → feature)

| Raw | Feature | Units |
| --- | --- | --- |
| `temperature_2m` | `temperature` | °C |
| `relative_humidity_2m` | `humidity` | % |
| `dew_point_2m` | `dew_point` | °C |
| `precipitation` | `precipitation` | mm/hour |
| `surface_pressure` | `surface_pressure` (+ alias `pressure`) | hPa |
| `cloud_cover` | `cloud_cover` | % |
| `visibility` | `visibility` | m (often missing — **not imputed**) |
| `wind_speed_10m` | `wind_speed` | m/s |
| `wind_direction_10m` | `wind_direction` | degrees |
| `wind_gusts_10m` | `wind_gusts` | m/s |
| `boundary_layer_height` | `pbl_height` | metres (**not imputed** if missing) |
| `wind_*_925hPa` / `850hPa` | same names | m/s / degrees (**not imputed**) |

Availability flags: `visibility_available`, `pbl_height_available`, `wind_speed_925hPa_available`, `wind_direction_925hPa_available`, `wind_speed_850hPa_available`, `wind_direction_850hPa_available`.

## Valid ranges (flag only — values not clipped)

| Feature | Min | Max |
| --- | ---: | ---: |
| `temperature` | -20.0 | 55.0 |
| `humidity` | 0.0 | 100.0 |
| `dew_point` | -30.0 | 45.0 |
| `precipitation` | 0.0 | 200.0 |
| `surface_pressure` | 900.0 | 1050.0 |
| `cloud_cover` | 0.0 | 100.0 |
| `visibility` | 0.0 | 100000.0 |
| `wind_speed` | 0.0 | 50.0 |
| `wind_direction` | 0.0 | 360.0 |
| `wind_gusts` | 0.0 | 80.0 |
| `pbl_height` | 0.0 | 5000.0 |
| `wind_speed_925hPa` | 0.0 | 80.0 |
| `wind_direction_925hPa` | 0.0 | 360.0 |
| `wind_speed_850hPa` | 0.0 | 80.0 |
| `wind_direction_850hPa` | 0.0 | 360.0 |

## City / station weather grids

Raw files contain **five** cities: delhi, noida, gurugram, ghaziabad, faridabad.

### Greater Noida (explicit)

Greater Noida (location_id=greater_noida) has no dedicated weather grid in data/raw/weather/*.csv. Proposed join: nearest-grid fallback to Noida weather (location_id=noida), labelled weather_grid_fallback=noida. Prefer adding a separate Greater Noida point later.

Fallback location_id: **`noida`**.

## Schema differences between years

All years share the same column schema as 2016 (21 expected columns). No year-to-year schema drift detected.

## Per-file summary

### `weather_2016.csv`

- **Rows:** 43,920 | **Columns:** 21 | **Size:** 7.123 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2016-01-01 00:00:00+00:00
- **Date end (UTC):** 2016-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,920
- **Unique city-hour rows:** 43,920
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2016.parquet` (43,920 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 4.3435 | 43.5935 | 0.0 | [-20.0, 55.0] |
| `humidity` | 7.9019823 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -2.3065 | 28.3675 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 21.1 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 968.39246 | 999.832 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 27.595825 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 1.3638979 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 1.4399999 | 56.88 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 4770.0 | 0.0 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2017.csv`

- **Rows:** 43,800 | **Columns:** 21 | **Size:** 6.863 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2017-01-01 00:00:00+00:00
- **Date end (UTC):** 2017-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,800
- **Unique city-hour rows:** 43,800
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2017.parquet` (43,800 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 2.95 | 44.1 | 0.0 | [-20.0, 55.0] |
| `humidity` | 8.99465 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -5.1 | 28.0 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 18.9 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 968.2794 | 1001.446 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 36.871452 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 0.8425087 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 1.08 | 66.6 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 4510.0 | 0.0 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2018.csv`

- **Rows:** 43,800 | **Columns:** 21 | **Size:** 6.859 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2018-01-01 00:00:00+00:00
- **Date end (UTC):** 2018-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,800
- **Unique city-hour rows:** 43,800
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2018.parquet` (43,800 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 3.05 | 43.25 | 0.0 | [-20.0, 55.0] |
| `humidity` | 6.678756 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -3.9 | 28.35 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 17.8 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 964.1253 | 1001.3625 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 40.32161 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 1.0809096 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 1.08 | 79.92 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 4595.0 | 0.0 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2019.csv`

- **Rows:** 43,800 | **Columns:** 21 | **Size:** 6.865 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2019-01-01 00:00:00+00:00
- **Date end (UTC):** 2019-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,800
- **Unique city-hour rows:** 43,800
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2019.parquet` (43,800 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 1.15 | 44.2 | 0.0 | [-20.0, 55.0] |
| `humidity` | 7.886594 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -0.65 | 28.5 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 17.9 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 967.32056 | 1000.6883 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 33.004364 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 1.101687 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 1.4399999 | 62.639996 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 4635.0 | 0.0 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2020.csv`

- **Rows:** 43,920 | **Columns:** 21 | **Size:** 6.882 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2020-01-01 00:00:00+00:00
- **Date end (UTC):** 2020-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,920
- **Unique city-hour rows:** 43,920
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2020.parquet` (43,920 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 1.85 | 44.15 | 0.0 | [-20.0, 55.0] |
| `humidity` | 7.81379 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -3.1 | 29.1 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 26.6 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 965.33624 | 1000.72577 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 37.038036 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 1.0230169 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 1.4399999 | 75.24 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 5040.0 | 2.2768670309653916e-05 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2021.csv`

- **Rows:** 43,800 | **Columns:** 21 | **Size:** 6.866 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2021-01-01 00:00:00+00:00
- **Date end (UTC):** 2021-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,800
- **Unique city-hour rows:** 43,800
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2021.parquet` (43,800 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 3.05 | 43.25 | 0.0 | [-20.0, 55.0] |
| `humidity` | 5.8215923 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -6.8 | 27.95 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 20.3 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 966.7997 | 1001.8852 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 39.523014 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 0.725207 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 1.08 | 72.0 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 4880.0 | 0.0 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2022.csv`

- **Rows:** 43,800 | **Columns:** 21 | **Size:** 6.862 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2022-01-01 00:00:00+00:00
- **Date end (UTC):** 2022-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,800
- **Unique city-hour rows:** 43,800
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2022.parquet` (43,800 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 3.15 | 46.35 | 0.0 | [-20.0, 55.0] |
| `humidity` | 6.5951953 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -5.15 | 27.4 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 16.2 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 967.5714 | 1000.7202 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 34.30594 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 1.2453395 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 1.08 | 71.64 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 5030.0 | 2.2831050228310503e-05 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2023.csv`

- **Rows:** 43,800 | **Columns:** 21 | **Size:** 6.866 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2023-01-01 00:00:00+00:00
- **Date end (UTC):** 2023-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,800
- **Unique city-hour rows:** 43,800
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2023.parquet` (43,800 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 1.95 | 44.0 | 0.0 | [-20.0, 55.0] |
| `humidity` | 8.433244 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -3.9 | 28.4 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 20.9 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 969.5053 | 1003.2957 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 36.102455 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 0.8951557 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 1.08 | 65.520004 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 4655.0 | 0.0 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2024.csv`

- **Rows:** 43,920 | **Columns:** 21 | **Size:** 6.773 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2024-01-01 00:00:00+00:00
- **Date end (UTC):** 2024-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,920
- **Unique city-hour rows:** 43,920
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2024.parquet` (43,920 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.4973 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 3.1 | 47.35 | 0.0 | [-20.0, 55.0] |
| `humidity` | 4.281128 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -7.4 | 28.55 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 69.6 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 965.4559 | 1000.5533 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 36.322556 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 0.75383914 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 0.71999997 | 62.279995 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 2340.0 | 0.0 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2025.csv`

- **Rows:** 43,800 | **Columns:** 21 | **Size:** 6.868 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2025-01-01 00:00:00+00:00
- **Date end (UTC):** 2025-12-31 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,800
- **Unique city-hour rows:** 43,800
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** True
- **Interim:** `weather_ncr_2025.parquet` (43,800 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 5.65 | 44.35 | 0.0 | [-20.0, 55.0] |
| `humidity` | 4.429447 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -9.35 | 27.8 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 25.7 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 967.0738 | 999.56433 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 31.604736 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 0.75383914 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 0.71999997 | 75.6 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 5420.0 | 0.0005707762557077625 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

### `weather_2026.csv`

- **Rows:** 30,480 | **Columns:** 21 | **Size:** 4.788 MB
- **Cities:** Delhi, Faridabad, Ghaziabad, Gurugram, Noida
- **Coordinates:**
  - Delhi: lat=28.57644844055176, lon=77.18678283691406
  - Faridabad: lat=28.43585205078125, lon=77.31818389892578
  - Ghaziabad: lat=28.646747589111328, lon=77.48004150390625
  - Gurugram: lat=28.43585205078125, lon=77.01136016845703
  - Noida: lat=28.506149291992188, lon=77.40614318847656
- **Date start (UTC):** 2026-01-01 00:00:00+00:00
- **Date end (UTC):** 2026-09-11 23:00:00+00:00
- **Expected hourly rows** (cities × hours in year): 43,800
- **Unique city-hour rows:** 30,480
- **Duplicate (city, date) rate:** 0.0
- **Timezone:** UTC (date column offset +00:00)
- **Conversion:** pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp
- **Year complete:** False — 2026 file ends mid-year / current year extract
- **Interim:** `weather_ncr_2026.parquet` (30,480 rows)

**Missingness (fraction NaN):**

| Variable | Missing rate |
| --- | ---: |
| `boundary_layer_height` | 0.0000 |
| `city` | 0.0000 |
| `cloud_cover` | 0.0000 |
| `date` | 0.0000 |
| `dew_point_2m` | 0.0000 |
| `is_day` | 0.0000 |
| `latitude` | 0.0000 |
| `longitude` | 0.0000 |
| `precipitation` | 0.0000 |
| `relative_humidity_2m` | 0.0000 |
| `sunshine_duration` | 0.0000 |
| `surface_pressure` | 0.0000 |
| `temperature_2m` | 0.0000 |
| `visibility` | 1.0000 |
| `wind_direction_10m` | 0.0000 |
| `wind_direction_850hPa` | 1.0000 |
| `wind_direction_925hPa` | 1.0000 |
| `wind_gusts_10m` | 0.0000 |
| `wind_speed_10m` | 0.0000 |
| `wind_speed_850hPa` | 1.0000 |
| `wind_speed_925hPa` | 1.0000 |

**Observed min/max vs valid ranges:**

| Feature | min | max | out-of-range rate | valid range |
| --- | ---: | ---: | ---: | --- |
| `temperature` | 2.1 | 44.4 | 0.0 | [-20.0, 55.0] |
| `humidity` | 8.876308 | 100.0 | 0.0 | [0.0, 100.0] |
| `dew_point` | -0.6 | 28.85 | 0.0 | [-30.0, 45.0] |
| `precipitation` | 0.0 | 53.5 | 0.0 | [0.0, 200.0] |
| `surface_pressure` | 969.7114 | 1001.6609 | 0.0 | [900.0, 1050.0] |
| `cloud_cover` | 0.0 | 100.0 | 0.0 | [0.0, 100.0] |
| `visibility` | None | None | nan | [0.0, 100000.0] |
| `wind_speed` | 0.0 | 31.76375 | 0.0 | [0.0, 50.0] |
| `wind_direction` | 0.95482427 | 360.0 | 0.0 | [0.0, 360.0] |
| `wind_gusts` | 0.71999997 | 72.36 | 0.0 | [0.0, 80.0] |
| `pbl_height` | 10.0 | 4500.0 | 0.0 | [0.0, 5000.0] |
| `wind_speed_925hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_925hPa` | None | None | nan | [0.0, 360.0] |
| `wind_speed_850hPa` | None | None | nan | [0.0, 80.0] |
| `wind_direction_850hPa` | None | None | nan | [0.0, 360.0] |

## Artifacts

| Path | Role |
| --- | --- |
| `data/raw/weather/weather_YYYY.csv` | Raw (immutable) |
| `data/interim/weather/weather_ncr_YYYY.parquet` | Normalized |
| `reports/weather_yearly_inventory.csv` / `.json` | Machine-readable inventory |
| `docs/WEATHER_SCHEMA_PROPOSAL.md` | Proposed training-schema update |

## Rebuild

```bash
python scripts/prepare_weather_yearly.py
```
