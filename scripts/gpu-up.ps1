# Brings up (or repairs) the GPU side on Colab through the official Colab CLI inside WSL, with nobody typing a key. Built to survive the blockers met in practice:
#   - the GPU you ask for is "Service Unavailable" (tries the next one of -Gpu, with retries and backoff)      - the runtime ended by itself or `stop` says Not Found
#   - a tunnel is refused (the launchers fall back to other tunnel providers; one server failing does not stop the other)
#   - WSL forgets its DNS on every start (colab-wsl.sh), wsl.exe prints a harmless warning on stderr, `colab exec` stops after 30 s of silence (--timeout)
#   - tunnel addresses and the voice key are new every session (the app is re-pointed and the key file rewritten, never printed)
#   - compute units are spent while a runtime is on (low balance is refused, -StopAfterMinutes is a safety net, -Stop releases it)
#   - the app's local services (MariaDB 3307, backend, frontend) are made sure of first (scripts\ensure-services.ps1)
#
#   powershell -File scripts\gpu-up.ps1 [-Gpu "L4,T4"] [-Lang hi|ur|en] [-NoImages] [-StopAfterMinutes 120]    start, or repair what is dead (safe to repeat)
#   powershell -File scripts\gpu-up.ps1 -Status      show runtime, servers and units, change nothing
#   powershell -File scripts\gpu-up.ps1 -Stop        release the runtime (stops spending units)
# Needs the one-time login (scripts\colab-login.cmd). Exit code: 0 = all asked for is healthy, 2 = running but one server is down (said clearly), 1 = failed.
param(
  [string]$Gpu = "L4,T4",
  [string]$Lang = "hi",
  [switch]$NoImages,
  [switch]$Stop,
  [switch]$Status,
  [int]$StopAfterMinutes = 0,
  [int]$MinUnits = 8
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root "backend"
$statePath = Join-Path $backend "storage\gpu-state.json"
function ToWsl([string]$p) { "/mnt/" + $p.Substring(0, 1).ToLower() + ($p.Substring(2) -replace "\\", "/") }
$wslRoot = ToWsl $root
function Say([string]$m) { Write-Host ("[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $m) }

# ---- Colab CLI through WSL ----
function Colab([string]$cmdline, [int]$timeout = 300) {
  $ErrorActionPreference = "Continue"   # inside this function only: a stderr line from wsl.exe must not stop the script
  # This PC's internet (and so WSL's DNS) drops now and then: a name-resolution or connection error is a passing hiccup, so ask again a few times.
  foreach ($try in 1..4) {
    $out = & wsl -d Ubuntu-22.04 -u root -e env COLAB_TIMEOUT=$timeout bash "$wslRoot/scripts/colab-wsl.sh" $cmdline 2>$null
    $t = (($out | Out-String) -replace "`0", "")
    if ($t -notmatch "Temporary failure in name resolution|Name or service not known|NameResolutionError|Max retries exceeded|Network is unreachable|Connection timed out") { return $t }
    Start-Sleep -Seconds (4 * $try)
  }
  return $t
}
function Get-Units {
  $u = Colab "usage" 90
  if ($u -notmatch "balance") {
    if ($u.Trim() -eq "") { throw "WSL did not answer (is Ubuntu-22.04 installed? run: wsl -l -v)" }
    throw "Not logged in to Colab: double-click scripts\colab-login.cmd first.`n$u"
  }
  $bal = [double]([regex]::Match($u, "balance:\s*([\d.]+)").Groups[1].Value)
  $rate = [double]([regex]::Match($u, "rate:\s*([\d.]+)").Groups[1].Value)
  $act = [int]([regex]::Match($u, "assignments:\s*(\d+)").Groups[1].Value)
  return [pscustomobject]@{ Balance = $bal; Rate = $rate; Active = $act }
}
function Run-OnRuntime([string]$header, [string]$bodyFile, [string]$name, [int]$timeout) {
  # Sends a python file (with a settings line in front) to the runtime. Written without a byte-order mark, which would break the kernel's parser.
  $dst = Join-Path $env:TEMP $name
  $text = $header + "`n" + [IO.File]::ReadAllText($bodyFile)
  [IO.File]::WriteAllText($dst, $text, (New-Object Text.UTF8Encoding $false))
  # "Connection was lost" is a passing hiccup of the CLI's link to the runtime: ask again (the servers on the runtime are not affected).
  foreach ($try in 1..3) {
    $o = Colab "exec -s gpu --timeout $timeout -f $(ToWsl $dst)" ($timeout + 40)
    if ($o -notmatch "Connection was lost|ConnectionError|Connection reset|WebSocket") { return $o }
    Say "the link to the runtime dropped (try $try of 3); asking again"
    Start-Sleep -Seconds 8
  }
  return $o
}
function Test-Alive {
  $f = Join-Path $env:TEMP "colab-alive.py"
  [IO.File]::WriteAllText($f, "print('alive')", (New-Object Text.UTF8Encoding $false))
  foreach ($try in 1..2) {
    if ((Colab "exec -s gpu --timeout 30 -f $(ToWsl $f)" 70) -match "alive") { return $true }
    Start-Sleep -Seconds 6
  }
  return $false
}
function Stop-Runtime {
  $r = Colab "stop -s gpu" 90
  # "Not Found" means the runtime had already ended by itself: that is the state we wanted
  if ($r -match "terminated") { Say "runtime released" } elseif ($r -match "Not Found|not found") { Say "the runtime had already ended" } else { Say "stop answered: $($r.Trim() -replace '\s+', ' ' | Select-Object -First 1)" }
}
function Write-State($o) {
  New-Item -ItemType Directory -Force -Path (Split-Path $statePath) | Out-Null
  ($o | ConvertTo-Json -Depth 4) | Set-Content -Path $statePath -Encoding UTF8
}

# ---- -Stop ----
if ($Stop) {
  Stop-Runtime
  $u = Get-Units
  Say ("units left {0}, usage rate {1}/h, active runtimes {2}" -f $u.Balance, $u.Rate, $u.Active)
  Write-State @{ running = $false; stoppedAt = (Get-Date).ToString("s"); balance = $u.Balance }
  return
}

# ---- local services first (the app must be able to receive the new addresses) ----
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "ensure-services.ps1") -NoFrontend | ForEach-Object { Say "services: $_" }
if ($LASTEXITCODE -ne 0) { throw "the local services could not be started (scripts\ensure-services.ps1)" }

$units = Get-Units
Say ("units {0}, usage rate {1}/h, active runtimes {2}" -f $units.Balance, $units.Rate, $units.Active)

function Probe([string]$which) {
  Push-Location $backend
  $o = (& node ./node_modules/tsx/dist/cli.mjs scripts/probe.ts $which 2>$null | Select-Object -Last 1)
  Pop-Location
  try { return ($o | ConvertFrom-Json) } catch { return [pscustomobject]@{ healthy = $false } }
}

# ---- -Status ----
if ($Status) {
  $st = Colab "status -s gpu" 60
  Say ("runtime: " + ($(if ($st -match "Status:") { ($st.Trim() -split "`n" | Select-Object -First 1) } else { "none" })))
  $p = Probe ""
  Say ("servers: " + ($p | ConvertTo-Json -Compress))
  return
}

# ---- the runtime: reuse a live one, otherwise start one, with fallbacks ----
$gpus = @($Gpu -split "[,\s]+" | Where-Object { $_ })
$fresh = $false
$st = Colab "status -s gpu" 60
if ($st -match "Status:") {
  if (Test-Alive) { Say "reusing the running runtime ($(([regex]::Match($st, 'Hardware: (\S+)')).Groups[1].Value))" }
  else { Say "the runtime does not answer: releasing it and starting a new one"; Stop-Runtime; $st = "" }
}
if ($st -notmatch "Status:") {
  if ($units.Balance -lt $MinUnits) { throw ("Only {0} compute units left (minimum {1}): not starting a GPU. Buy units or use Kaggle." -f $units.Balance, $MinUnits) }
  $got = $null
  foreach ($g in $gpus) {
    foreach ($attempt in 1..3) {
      Say "asking Colab for a $g (try $attempt of 3)"
      $r = Colab "new -s gpu --gpu $g" 300
      if ($r -match "READY") { $got = $g; break }
      $why = ($r -split "`n" | Where-Object { $_ -match "Error|Unavailable|limit|quota|units" } | Select-Object -Last 1)
      Say "no $g yet: $($why.Trim())"
      if ($r -match "usage limit|quota|insufficient|exhaust") { break }   # retrying will not help: next GPU or give up
      Start-Sleep -Seconds (@(15, 45, 90)[$attempt - 1])
    }
    if ($got) { break }
  }
  if (-not $got) { throw "Colab gave no GPU of [$Gpu] (Service Unavailable or no units). Try again in a few minutes, add another GPU name to -Gpu (G4, A100), or use the Kaggle notebook." }
  $fresh = $true
  Say "runtime ready: $got"
}

# ---- the servers ----
$need = @("voice"); if (-not $NoImages) { $need = @("flux", "voice") }
function Launch([string[]]$which, [bool]$relaunch) {
  $hdr = "NEED = [" + (($which | ForEach-Object { "'$_'" }) -join ", ") + "]`nRELAUNCH = " + $(if ($relaunch) { "True" } else { "False" })
  Say ("starting " + ($which -join " + ") + $(if ($relaunch) { " (again)" } else { "" }))
  $o = Run-OnRuntime $hdr (Join-Path $root "kaggle\colab-launch.py") "colab-launch-run.py" 150
  if ($o -notmatch "started \[") { Say "launch answered: $($o.Trim() -replace '\s+', ' ')" }
  $m = [regex]::Match($o, "(NVIDIA[^\r\n]*)")
  if ($m.Success) { Say "GPU: $($m.Groups[1].Value.Trim())" }
}
function Poll([string[]]$which, [int]$wait) {
  # Short polls of 45 s each (a long silent `colab exec` was the thing whose link to the runtime kept dropping); the overall wait is the sum.
  $t0 = Get-Date
  $o = ""
  do {
    $hdr = "NEED = [" + (($which | ForEach-Object { "'$_'" }) -join ", ") + "]`nWAIT = 40"
    $o = Run-OnRuntime $hdr (Join-Path $root "kaggle\colab-poll.py") "colab-poll-run.py" 100
    $fx = [regex]::Match($o, "flux url\s*:\s*(https://\S+)").Groups[1].Value
    $vx = [regex]::Match($o, "voice url\s*:\s*(https://\S+)").Groups[1].Value
    $done = (("flux" -notin $which) -or $fx) -and (("voice" -notin $which) -or $vx)
  } while (-not $done -and ((Get-Date) - $t0).TotalSeconds -lt $wait)
  [pscustomobject]@{
    Flux = $fx; Voice = $vx   # only real https addresses: the runtime prints "None" for a server that has none
    FluxFailing = ($o -match "flux tunnel failing: True"); VoiceFailing = ($o -match "voice tunnel failing: True")
    FluxUp = ($o -match "flux local up: True"); VoiceUp = ($o -match "voice local up: True")
    Key = ($o -match "key saved: True"); Raw = $o
  }
}
$url = @{ flux = ""; voice = "" }
if ($fresh) { Launch $need $false }
else {
  $q = Poll $need 6
  $dead = @()
  if ("flux" -in $need) { if ($q.Flux -and (Probe "--flux").healthy) { $url.flux = $q.Flux } else { $dead += "flux" } }
  if ("voice" -in $need) { if ($q.Voice -and (Probe "--voice").healthy) { $url.voice = $q.Voice } else { $dead += "voice" } }
  if ($dead.Count) { Say ("not healthy: " + ($dead -join ", ") + ": starting those again"); Launch $dead $true }
  else { Say "both servers already healthy" }
}
$missing = @($need | Where-Object { -not $url[$_] })
if ($missing.Count) {
  $p = Poll $missing 330
  if ($p.Flux) { $url.flux = $p.Flux }
  if ($p.Voice) { $url.voice = $p.Voice }
  # One server without an address (its tunnel was refused): start just that one again, up to twice, before settling for what we have.
  foreach ($round in 1..2) {
    $still = @($need | Where-Object { -not $url[$_] })
    if (-not $still.Count) { break }
    Say ("no public address yet for " + ($still -join ", ") + " (try $round of 2 again)")
    Launch $still $true
    $p = Poll $still 200
    if ($p.Flux) { $url.flux = $p.Flux }
    if ($p.Voice) { $url.voice = $p.Voice }
  }
}
if (-not $url.voice) { throw "VoiceStudio never got a public address; look at the runtime log (colab exec cat /content/vs.log)." }

# ---- point the app at the servers, key, models, voices ----
Push-Location $backend
if ($url.flux) { & node scripts/set-flux-url.js $url.flux | Out-Null }
& node scripts/set-voicestudio.js $url.voice | Out-Null
Pop-Location
$keyFile = Join-Path $backend "storage\voice-key.txt"
$keyOk = $false
foreach ($i in 1..3) {
  Colab "download -s gpu /content/vskey.txt $(ToWsl $keyFile)" 120 | Out-Null
  if ((Test-Path $keyFile) -and (Get-Item $keyFile).Length -ge 32) { $keyOk = $true; break }
  Start-Sleep 10
}
if (-not $keyOk) { throw "the voice key could not be copied from the runtime" }
Push-Location $backend
$setupOk = $false
foreach ($i in 1..2) {
  $o = & node ./node_modules/tsx/dist/cli.mjs scripts/voice-setup.ts --accept-omnivoice-licence --lang $Lang 2>&1 | Out-String
  if ($o -match "voice setup done") { $setupOk = $true; break }
  Say "voice setup did not finish (try $i of 2): $((($o -split "`n") | Select-String 'FAILED' | Select-Object -First 1))"
  Start-Sleep 20
}
Pop-Location

# ---- verify through the app, record the state ----
$pv = Probe "--voice"
$pf = $null; if ($url.flux) { $pf = Probe "--flux" }
$fluxOk = [bool]($pf -and $pf.healthy)
$u2 = Get-Units
$state = [ordered]@{
  running = $true; updatedAt = (Get-Date).ToString("s"); fresh = $fresh
  fluxUrl = $url.flux; voiceUrl = $url.voice; fluxHealthy = $fluxOk; voiceHealthy = [bool]$pv.healthy; voiceSetup = $setupOk
  balance = $u2.Balance; usageRatePerHour = $u2.Rate
}
Write-State $state
Say ("voice: {0} | flux: {1} | units {2} (rate {3}/h)" -f $(if ($pv.healthy) { "OK" } else { "NOT healthy" }), $(if ($NoImages) { "not requested" } elseif ($fluxOk) { "OK" } else { "NOT healthy" }), $u2.Balance, $u2.Rate)

if ($StopAfterMinutes -gt 0) {
  # Keeps the runtime busy (an idle one is dropped by Colab within about an hour) and releases it when the time is up.
  Start-Process -FilePath "powershell.exe" -WindowStyle Hidden -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $PSScriptRoot "gpu-keepalive.ps1"), "-Minutes", $StopAfterMinutes
  Say "keep-alive and safety net: the runtime is kept busy and released in $StopAfterMinutes minutes"
}
if (-not $pv.healthy -or (-not $NoImages -and -not $fluxOk)) {
  if (-not $NoImages -and -not $fluxOk) { Say "FLUX is NOT available this session (its tunnel could not be opened). Voice works. Run this script again, or try -Gpu L4 / another time; images need FLUX." }
  exit 2
}
Say "GPU side is up. Release it when done: powershell -File scripts\gpu-up.ps1 -Stop"
exit 0
