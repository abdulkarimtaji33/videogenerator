# Makes sure the local services of this project are running, and starts only the ones that are not (safe to run any time, also from other scripts):
#   MariaDB of THIS project on port 3307 (the other project's MySQL on 3306 is never touched), the backend on 4501 and the frontend on 4500.
#   powershell -File scripts\ensure-services.ps1 [-Restart] [-NoFrontend]
# -Restart restarts the backend and the frontend (needed after code or .env changes). Get-NetTCPConnection and taskkill do not work on this PC, so
# ports are tested with a socket and owners found with netstat.
param([switch]$Restart, [switch]$NoFrontend)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Test-Port([int]$port) {
  try {
    $c = New-Object System.Net.Sockets.TcpClient
    $iar = $c.BeginConnect("127.0.0.1", $port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(800) -and $c.Connected
    $c.Close()
    return $ok
  } catch { return $false }
}
function Get-PortPid([int]$port) {
  $l = netstat -ano | Select-String ":$port .*LISTENING" | Select-Object -First 1
  if ($l) { return [int](($l.Line.Trim() -split "\s+")[-1]) }
  return $null
}
function Wait-Port([int]$port, [int]$seconds) {
  $t0 = Get-Date
  while (((Get-Date) - $t0).TotalSeconds -lt $seconds) { if (Test-Port $port) { return $true }; Start-Sleep 1 }
  return $false
}
function Stop-Port([int]$port) {
  $p = Get-PortPid $port
  if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue; Start-Sleep 2 }
}
function Wait-Http([string]$url, [int]$seconds) {
  $t0 = Get-Date
  while (((Get-Date) - $t0).TotalSeconds -lt $seconds) {
    try { if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 $url).StatusCode -eq 200) { return $true } } catch { }
    Start-Sleep 2
  }
  return $false
}
$report = [ordered]@{}

# 1. MariaDB on 3307 (this project's own data; 3306 belongs to another project and is never started, stopped or touched)
if (-not (Test-Port 3307)) {
  $mysqld = "C:\xampp\mysql\bin\mysqld.exe"
  if (-not (Test-Path $mysqld)) { throw "mysqld.exe not found at $mysqld" }
  Start-Process -FilePath $mysqld -ArgumentList "--defaults-file=C:\xampp\mysql\bin\my.ini", "--port=3307" -WindowStyle Hidden
  if (-not (Wait-Port 3307 60)) { throw "MariaDB did not start on port 3307" }
  $report.mariadb = "started"
} else { $report.mariadb = "running" }

# 2. Backend on 4501 (restarted after code or .env changes)
if ($Restart -or -not (Test-Port 4501)) {
  Stop-Port 4501
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "cd /d `"$root\backend`" && set MYSQL_PORT=3307&& node .\node_modules\tsx\dist\cli.mjs src\server.ts > `"$env:TEMP\be.log`" 2>&1" -WindowStyle Hidden
  if (-not (Wait-Port 4501 60)) { throw "the backend did not start on 4501; see $env:TEMP\be.log" }
  if (-not (Wait-Http "http://localhost:4501/api/voices/languages" 40)) { throw "the backend listens but does not answer; see $env:TEMP\be.log" }
  $report.backend = "started"
} else { $report.backend = "running" }

# 3. Frontend on 4500
if (-not $NoFrontend) {
  if ($Restart -or -not (Test-Port 4500)) {
    Stop-Port 4500
    if (-not (Test-Path "$root\frontend\.next\BUILD_ID")) {
      Push-Location "$root\frontend"; npx next build 2>&1 | Out-Null; Pop-Location
    }
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "cd /d `"$root\frontend`" && npx next start -p 4500 > `"$env:TEMP\fe.log`" 2>&1" -WindowStyle Hidden
    if (-not (Wait-Port 4500 90)) { throw "the frontend did not start on 4500; see $env:TEMP\fe.log" }
    $report.frontend = "started"
  } else { $report.frontend = "running" }
}
Write-Host (($report.GetEnumerator() | ForEach-Object { "$($_.Key): $($_.Value)" }) -join " | ")
