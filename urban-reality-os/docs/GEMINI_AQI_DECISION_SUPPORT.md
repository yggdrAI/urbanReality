# Gemini as grounded AQI decision-support

## Architecture

```
RAW DATA → AQI ENGINE → LightGBM FORECAST → EXPLAINABILITY / HOTSPOTS / EXPOSURE
        → STRUCTURED DECISION CONTEXT → Gemini → Explanation + Recommendations → Urban Reality UI
```

**Gemini is not the forecasting engine.** LightGBM + conformal intervals remain the source of truth for AQI numbers, forecast values, and prediction intervals.

## Setup

1. Copy `server/.env.example` → `server/.env`
2. Set **server-side only**:
   ```
   GEMINI_API_KEY=your_key_here
   GEMINI_MODEL=gemini-flash-latest
   AQI_FORECAST_URL=http://127.0.0.1:8000
   PORT=3001
   ```
   Default model is `gemini-flash-latest` (stable for current Google AI keys; override with `GEMINI_MODEL` if needed).
3. Frontend (repo root `.env`):
   ```
   VITE_GEMINI_BACKEND_URL=/gemini-api
   ```
4. Start services:
   - AQI FastAPI `:8000`
   - Gemini Express: `cd server && npm run dev` (`:3001`)
   - Vite: `npm run dev` (`:5173`)

**Never** put `GEMINI_API_KEY` in any `VITE_*` variable, frontend bundle, or git.

## API (proxied as `/gemini-api`)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/aqi-gemini/status` | Key configured? model? |
| POST | `/api/aqi-gemini/why-here` | Location explanation |
| POST | `/api/aqi-gemini/explain-forecast` | Forecast narrative |
| POST | `/api/aqi-gemini/recommendations` | Role-aware guidance |
| POST | `/api/aqi-gemini/priority` | Priority zone narrative |
| POST | `/api/aqi-gemini/data-quality` | Reliability narrative |
| POST | `/api/aqi-gemini/chat` | Copilot Q&A |

Body: `{ context: <decisionContext>, question?, role?, history? }`  
Context is assembled client-side from existing adapters (`buildAqiDecisionContext`) — verified ML / analytics only.

## Tools (read-only)

Gemini may call only: `get_current_aqi`, `get_forecast`, `get_prediction_interval`, `get_feature_importance`, `get_hotspots`, `get_data_quality`, `get_weather` — each hits FastAPI with validated station ids. No DB/filesystem access.

## UI

Inside AQI Forecast right panel:

- **WHY HERE?** + **ASK GEMINI — WHY HERE?** / **EXPLAIN FORECAST**
- Role recommendation chips (Citizen / Authority / Emergency)
- **AI PRIORITY ANALYSIS** / **EXPLAIN RELIABILITY**
- **AI AIR QUALITY COPILOT** chat with suggested questions

If Gemini is offline, deterministic fallbacks still render; AQI charts/maps keep working.

## SIH one-liner

> Our forecasting engine performs numerical prediction with trained ML models. Gemini acts as a grounded decision-support layer that interprets model outputs, explains pollution drivers, and converts analytics into actionable recommendations for citizens and authorities.

## Demo flow

1. Open Urban Reality → **AQI Forecast**
2. Select a polluted station (e.g. Anand Vihar)
3. Review current AQI + forecast chart
4. Click **ASK GEMINI — WHY HERE?**
5. Click **EXPLAIN FORECAST**
6. Open **PRIORITY ZONES** → **AI PRIORITY ANALYSIS**
7. Ask Copilot: “Which area should authorities prioritize and why?”

## Security

- API key server-only
- Rate limiting on `/api/aqi-gemini`
- Prompt-injection neutralization
- Schema validation before UI render
- Tool allow-list + argument validation
