@echo off
echo Starting Urban Reality Services...
start "UR-AQI-API" cmd /k "cd /d F:\urbanReality\urban-reality-os\AQI_Forecasting && python -m uvicorn api.app:app --host 0.0.0.0 --port 8000 --reload"
start "UR-Gemini" cmd /k "cd /d F:\urbanReality\urban-reality-os\server && npm run dev"
start "UR-Backend" cmd /k "cd /d F:\urbanReality\urban-reality-os\backend && npm run start"
start "UR-Vite" cmd /k "cd /d F:\urbanReality\urban-reality-os && npm run dev -- --host 0.0.0.0 --port 5173"
echo All 4 services launched in separate windows.
