$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$logs = Join-Path (Split-Path -Parent $root) 'session-logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
function Test-UrbanPort([int]$port) {
    $socket = [Net.Sockets.TcpClient]::new()
    try { return $socket.ConnectAsync('127.0.0.1',$port).Wait(400) -and $socket.Connected }
    catch { return $false }
    finally { $socket.Dispose() }
}
function Start-UrbanProcess($name,$port,$folder,$program,$arguments) {
    if (Test-UrbanPort $port) { Write-Output "Port $port occupied. Skipping $name."; return }
    Start-Process -WindowStyle Hidden -WorkingDirectory (Join-Path $root $folder) -FilePath $program -ArgumentList $arguments -RedirectStandardOutput "$logs/$name.out.log" -RedirectStandardError "$logs/$name.err.log"
}
if (!(Test-UrbanPort 27017)) {
    $mongo = Get-ChildItem "$env:ProgramFiles/MongoDB/Server/*/bin/mongod.exe" -ErrorAction SilentlyContinue | Select-Object -Last 1
    if ($mongo) {
        $db = New-Item -ItemType Directory -Force -Path "$env:LOCALAPPDATA/UrbanReality/mongodb"
        Start-UrbanProcess urban-db 27017 . $mongo.FullName "--bind_ip 127.0.0.1 --port 27017 --dbpath `"$($db.FullName)`" --logpath `"$($db.FullName)/mongo.log`" --logappend"
    } else { Write-Warning 'No local MongoDB installation found. Check backend storage settings.' }
}
Start-UrbanProcess urban-web 5173 . npm.cmd 'run dev -- --host 127.0.0.1'
Start-UrbanProcess urban-aqi 8000 AQI_Forecasting python '-m uvicorn api.app:app --host 127.0.0.1 --port 8000'
Start-UrbanProcess urban-dashboard 8501 AQI_Forecasting python '-m streamlit run dashboard/app.py --server.address 127.0.0.1 --server.port 8501 --server.headless true --browser.gatherUsageStats false'
Start-UrbanProcess urban-node 5000 backend npm.cmd 'run start'
Start-UrbanProcess urban-gemini 3001 server npm.cmd 'run dev'
foreach ($port in 5173,8000,8501,5000,3001) {
    $limit = (Get-Date).AddSeconds(50)
    while (!(Test-UrbanPort $port)) {
        if ((Get-Date) -gt $limit) { throw "Port $port unavailable. Check $logs" }
        Start-Sleep -Milliseconds 500
    }
    Write-Output "Listening on port $port"
}
Write-Output 'Open http://127.0.0.1:5173/'
