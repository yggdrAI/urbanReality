# Urban Reality AQI Demo

Frozen for SIH evaluation. Do **not** retrain or change the ML pipeline.

## Start API

```bash
cd AQI_Forecasting
python -m uvicorn api.app:app --host 127.0.0.1 --port 8000
```

## Start UI

```bash
cd urban-reality-os
npm run dev
```

## Open

http://127.0.0.1:5173/

## Demo

1. Skip intro
2. Open **NCR AQI Forecast** (panel on the map)
3. Select **DEL_AV** (Anand Vihar)
4. Show **Latest AQI** + observation timestamp + category
5. Show **+1h / +6h / +12h / +24h**
6. Show **72-hour forecast** chart
7. Switch to **DEL_ALI** (Alipur)
8. Show that Latest AQI and the 72h forecast change

## Talking points

| Item | Value |
|------|--------|
| API | `http://127.0.0.1:8000` (Vite proxy `/aqi-api`) |
| Production model | LightGBM |
| Stations | 38 (Delhi NCR CPCB) |
| Forecast horizon | 72 hourly steps |
| Current observation | `current_aqi` from CPCB live (`DATA_GOV_API_KEY`) when reachable; otherwise last archive row marked **stale / Data delayed** |
| Full forecast | LightGBM `forecasts[]` from `GET /api/v1/forecast?station=...` |
| Labels | **Current AQI** only when fresh live CPCB; otherwise **Latest available AQI** + delayed banner |

## Live current AQI (required for real-time)

Set in `AQI_Forecasting/.env`:

```bash
DATA_GOV_API_KEY=<your data.gov.in key>
```

Register at https://www.data.gov.in/ and subscribe to the CPCB realtime resource.
Without this key (or if data.gov.in returns errors), the API **will not invent** live AQI — it shows the last `hourly_station.parquet` observation as **stale**.

## Key endpoints

- `GET /api/v1/health`
- `GET /api/v1/stations`
- `GET /api/v1/station-card?station=DEL_AV`
- `GET /api/v1/forecast?station=DEL_AV`

## If something fails

1. Confirm API health: open `http://127.0.0.1:8000/api/v1/health`
2. Confirm UI: `http://127.0.0.1:5173/`
3. For real-time current AQI: confirm `DATA_GOV_API_KEY` and data.gov.in reachability
4. Restart both processes with the commands above (clean ports 8000 and 5173 first)
5. Do **not** retrain or regenerate forecasts during evaluation unless intentionally refreshing model origin
