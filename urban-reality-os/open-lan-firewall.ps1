# Allow Urban Reality LAN ports through Windows Firewall (run once as Administrator)
# Right-click PowerShell → Run as administrator → paste, or:
#   powershell -ExecutionPolicy Bypass -File .\open-lan-firewall.ps1

$ports = 5173, 8000, 3001, 5000
foreach ($p in $ports) {
  $name = "UrbanReality-LAN-$p"
  if (Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue) {
    Write-Host "Already exists: $name"
    continue
  }
  New-NetFirewallRule -DisplayName $name `
    -Direction Inbound -Protocol TCP -LocalPort $p `
    -Action Allow -Profile Private,Domain |
    Out-Null
  Write-Host "Added: $name (TCP $p)"
}

Write-Host ""
Write-Host "Done. On phones use: http://$((Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -match 'Wi-Fi|WLAN' -and $_.IPAddress -notlike '169.*' } | Select-Object -First 1 -ExpandProperty IPAddress)):5173/"
