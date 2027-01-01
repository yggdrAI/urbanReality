# Runtime Validation Report

**Generated**: 2026-11-03T11:33:00+05:30  
**Target**: `F:\urbanReality`

## Summary

| Step | Status | Exit Code | Details |
|---|---|---:|---|
| Frontend build | PASS | 0 | Vite production build completed |
| Frontend/server tests | PASS | 0 | 13 Node test files executed successfully |
| AQI API tests | FAIL | 2 | 5 passed, 2 failed; existing metadata assertions expect `DEVELOPMENT_INTERIM`, runtime reports `CPCB_NCR_HOURLY_PRIMARY` |
| Backend tests | FAIL | 1 | Configured glob `tests/**/*.test.js` resolves to no files |
| Service startup | PASS | 0 | Vite, backend, Gemini, AQI API, and Streamlit all listening |
| HTTP smoke tests | PASS | 0 | All required service roots/health/API routes returned 200 |
| Browser smoke test | PASS | 0 | Chromium reached the Vite frontend and captured the onboarding screen |

## Running Services

| Service | URL | Result |
|---|---|---|
| Vite frontend | http://127.0.0.1:5173/ | 200 |
| Node backend | http://127.0.0.1:5000/ | 200 |
| Gemini backend | http://127.0.0.1:3001/api/health | 200 |
| AQI FastAPI | http://127.0.0.1:8000/api/v1/health | 200 |
| AQI Streamlit dashboard | http://127.0.0.1:8501/ | 200 |

## AQI API Coverage

The following live routes returned 200:

- `/api/v1/health`
- `/api/v1/locations`
- `/api/v1/current`
- `/api/v1/forecast`
- `/api/v1/model-info`
- `/docs`

## Environment

```text
docker: AVAILABLE — daemon responded to docker info
node: AVAILABLE — v20.19.6
playwright: AVAILABLE — Chromium installed successfully
infra-tier: NOT REQUIRED FOR LIVE SMOKE — services started without container dependencies
browser-tier: PRIMARY(Playwright) — frontend screenshot completed
```

## Issues Found

| # | Severity | Description |
|---:|---|---|
| 1 | Medium | AQI tests are stale relative to current data-role metadata: two assertions expect `DEVELOPMENT_INTERIM`, while the API reports `CPCB_NCR_HOURLY_PRIMARY`. |
| 2 | Medium | Backend `npm test` references `backend/tests/**/*.test.js`, but that directory/test glob does not exist. |
| 3 | Low | Root `package.json` has no `test` script; tests are defined under `urban-reality-os/package.json`. |
| 4 | Low | Vite build emits large-chunk warnings; build still succeeds. |

## Evidence

- Logs: `session-logs/`
- Browser smoke screenshot: `session-logs/frontend-smoke.png`
