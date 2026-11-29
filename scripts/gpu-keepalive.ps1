# Keeps the Colab runtime "gpu" from being dropped for idleness (a runtime without kernel activity ended by itself within about an hour), then releases it.
# Started in the background by gpu-up.ps1 -StopAfterMinutes N; it can also be run by hand:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\gpu-keepalive.ps1 -Minutes 120
# Every 4 minutes it runs a one-line python statement on the runtime (kernel activity); when the time is up, or when the runtime is gone, it stops
# (and calls gpu-up.ps1 -Stop so the units stop being spent).
param([int]$Minutes = 120, [int]$EverySeconds = 240)
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$wslRoot = "/mnt/" + $root.Substring(0, 1).ToLower() + ($root.Substring(2) -replace "\\", "/")
$f = Join-Path $env:TEMP "colab-keepalive.py"
[IO.File]::WriteAllText($f, "import time; print('ok', int(time.time()))", (New-Object Text.UTF8Encoding $false))
$wslf = "/mnt/" + $f.Substring(0, 1).ToLower() + ($f.Substring(2) -replace "\\", "/")
$end = (Get-Date).AddMinutes($Minutes)
$misses = 0
while ((Get-Date) -lt $end) {
  Start-Sleep -Seconds $EverySeconds
  $o = & wsl -d Ubuntu-22.04 -u root -e env COLAB_TIMEOUT=70 bash "$wslRoot/scripts/colab-wsl.sh" "exec -s gpu --timeout 30 -f $wslf" 2>$null
  if ((($o | Out-String) -replace "`0", "") -match "ok \d+") { $misses = 0 } else { $misses++ }
  if ($misses -ge 3) { break }   # the runtime is gone (or unreachable for 12 minutes): nothing left to keep alive
}
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "gpu-up.ps1") -Stop | Out-Null
