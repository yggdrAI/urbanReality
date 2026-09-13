@echo off
REM Urban Reality — LAN demo launcher (same Wi-Fi)
REM Phone / laptop URL: http://<this-PC-LAN-IP>:5173

cd /d "%~dp0"

echo.
echo === Urban Reality LAN Demo ===
echo Starting AQI API :8000, Gemini :3001, Backend :5000, Vite :5173
echo.

start "UR-AQI-API" cmd /k "cd /d %~dp0AQI_Forecasting && python -m uvicorn api.app:app --host 0.0.0.0 --port 8000 --reload"
timeout /t 2 /nobreak >nul
start "UR-Gemini" cmd /k "cd /d %~dp0server && npm run dev"
timeout /t 1 /nobreak >nul
start "UR-Backend" cmd /k "cd /d %~dp0backend && npm run start"
timeout /t 1 /nobreak >nul
start "UR-Vite" cmd /k "cd /d %~dp0 && npm run dev -- --host 0.0.0.0 --port 5173"

echo.
echo Waiting for Vite...
timeout /t 4 /nobreak >nul

for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4 Address"') do (
  set IP=%%a
)
set IP=%IP: =%
echo.
echo Open on this PC:     http://localhost:5173/
echo Open on phones/WiFi: http://%IP%:5173/
echo.
echo Keep the 4 terminal windows open. Press any key to exit this launcher.
pause >nul
