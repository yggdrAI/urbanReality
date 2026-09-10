# Features

All features are computed **as of origin time t**. A feature may use observations at t or earlier. It may never use AQI or pollutants from t+1 … t+72.

Targets are created with `groupby(station).shift(-h)` and live only in `target_aqi_h{h}` columns. They are excluded from the model matrix.

Timezone: Asia/Kolkata. Hour-of-day features are local civil time.

---

## Contemporaneous (known at t)

| Name | Meaning | Timestamp |
| --- | --- | --- |
| `aqi` | CPCB NAQI, capped 0–500, from hourly concentrations (nowcast-style) | t |
| `pm25`, `pm10`, `no2`, `so2`, `co`, `o3`, `nh3` | Hourly concentrations | t |
| `temperature`, `humidity`, `wind_speed`, `pressure`, `precipitation`, `cloud_cover`, `visibility`, `shortwave_radiation` | Open-Meteo (or bundled, if download failed) | t (training: historical observation). At inference, contemporaneous weather columns are overwritten from **current forecast** at the target hour when available — see `docs/WEATHER_MODES.md`. |
| `pbl_height` | Bundled PBL when present | t |
| `wind_sin`, `wind_cos` | Wind direction encoding | t |
| `heat_index` | Steadman/Rothfusz, only meaningful at high T | t |

Official CPCB AQI uses **24-hour** averages (8-hour for CO and O3). The hourly `aqi` column is a nowcast against the same breakpoints so that a 72-step hourly model has a defined target. Sub-indices still use the official piecewise-linear formula.

---

## Calendar (known for any future hour)

These are deterministic functions of a timestamp. Using the **target hour’s** clock would also be valid (the clock is known in advance). The training table stores calendar features of the **origin** timestamp; the 1-hour model therefore sees the hour of t, which is nearly the hour of t+1.

| Name | Notes |
| --- | --- |
| `hour`, `dayofweek`, `month`, `dayofyear` | Local |
| `hour_sin/cos`, `doy_sin/cos`, `month_sin/cos` | Cyclic encoding |
| `is_weekend` | Saturday/Sunday |
| `season` | winter DJF, summer MAM, monsoon JJAS, post-monsoon ON |
| `is_stubble_season` | October–November, a documented NCR emissions regime. This is a calendar proxy, not FIRMS FRP. |

---

## Lags

Computed with `groupby(station_id).shift(k)` so station A cannot see station B.

### Primary (`aqi`, `pm25`, `pm10`)

`k ∈ {1, 2, 3, 6, 12, 24, 48, 72}` → `{var}_lag_{k}h`

Uses data through **t−k**. At origin t the current value `{var}` is also a feature; `{var}_lag_1h` is t−1.

### Secondary (other pollutants + weather)

`k ∈ {1, 6, 12, 24}`

The reduced set is a compute/memory choice. Enable the full lag list in `config/config.yaml` if you have RAM.

---

## Rolling windows

Windows include time **t** (known) and exclude t+1.

Windows for primary variables: 3, 6, 12, 24, 48, 72 hours.

Statistics: mean, std, min, max, median.

Name: `{var}_roll_{w}h_{stat}`

Secondary variables: windows 3 and 24; mean and std only.

`min_periods` is `max(1, window/2)` so the start of each station series is not entirely dropped.

---

## Targets (not features)

| Column | Meaning |
| --- | --- |
| `target_aqi_h1` … `target_aqi_h72` | AQI at t+h |
| `target_timestamp_h{h}` | Timestamp of that future hour |

Direct models are trained for h ∈ {1, 6, 12, 24, 48, 72}. Recursive 72-hour paths reuse the h=1 model.

---

## Leakage rules enforced in tests

- Lag 3 at row 10 equals the value at row 7 on a monotonic hourly toy series.
- A 3-hour rolling mean at t uses t−2, t−1, t — never t+1.
- Seasonal naive for h=48 uses AQI(t), not AQI(t+24).

---

## Operational weather at forecast time

At inference, Open-Meteo **current forecast** weather is fetched and injected into the same
contemporaneous weather columns used in the training schema (`src/weather_modes.py`) before
`predict`. Pollution lags/rolls remain as-of origin. Training still uses
`historical_observation` archive weather; as-of historical forecasts do not overlap the
INTERIM 2016–2019 extract — see `docs/WEATHER_MODES.md` and
`reports/forecast_aware_weather_status.json`.
