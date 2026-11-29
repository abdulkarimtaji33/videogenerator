# Keeps the Colab runtime "gpu" from being ended for idleness, then releases it. Colab ended runtimes 25 to 45 minutes after the last real work even though a
# one-line ping was sent every 4 minutes, so this keeps the kernel BUSY: it sends kaggle\colab-busy.py (a cell that runs for about 5 minutes and prints
# every 25 s) over and over. Started in the background by gpu-up.ps1 -StopAfterMinutes N; it can also be run by hand:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\gpu-keepalive.ps1 -Minutes 120
# It stops when the time is up or when the runtime is gone (three slices in a row without an answer), and then calls gpu-up.ps1 -Stop so the units stop.
param([int]$Minutes = 120)
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$wslRoot = "/mnt/" + $root.Substring(0, 1).ToLower() + ($root.Substring(2) -replace "\\", "/")
$busy = "$wslRoot/kaggle/colab-busy.py"
$end = (Get-Date).AddMinutes($Minutes)
$misses = 0
while ((Get-Date) -lt $end) {
  $o = & wsl -d Ubuntu-22.04 -u root -e env COLAB_TIMEOUT=360 bash "$wslRoot/scripts/colab-wsl.sh" "exec -s gpu --timeout 90 -f $busy" 2>$null
  if ((($o | Out-String) -replace "`0", "") -match "busy") { $misses = 0 } else { $misses++; Start-Sleep -Seconds 20 }
  if ($misses -ge 3) { break }   # the runtime is gone (or unreachable): nothing left to keep busy
}
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "gpu-up.ps1") -Stop | Out-Null
