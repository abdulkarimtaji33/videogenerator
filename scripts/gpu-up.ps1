# One command to bring up the GPU side on Colab through the official Colab CLI (inside WSL), with nobody typing a key:
#   powershell -File scripts\gpu-up.ps1 [-Gpu L4|T4|G4|A100|H100] [-Lang hi|ur|en] [-Stop]
# Needs a one-time login first (double-click scripts\colab-login.cmd). Uses compute units while the runtime is on (L4 is about 2.3 units/hour).
# What it does: starts a runtime (or reuses session "gpu"), starts the FLUX and VoiceStudio servers from the GitHub launchers, waits for
# their public addresses, copies the generated voice key straight into backend\storage\voice-key.txt (never printed), points the app at both
# addresses, and runs backend\scripts\voice-setup.ts (models and the five voices). -Stop releases the runtime to stop spending units.
param([string]$Gpu = "L4", [string]$Lang = "hi", [switch]$Stop)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$wslRoot = "/mnt/" + $root.Substring(0, 1).ToLower() + ($root.Substring(2) -replace "\\", "/")
$wsl = "wsl -d Ubuntu-22.04"

function Colab([string]$cmdline, [int]$timeout = 300) {
  # scripts/colab-wsl.sh fixes the DNS inside WSL and runs the CLI as the normal WSL user.
  # wsl.exe itself prints a harmless network warning on stderr, so only stdout (where the CLI output is) is kept.
  $ErrorActionPreference = "Continue"   # inside this function only: a stderr line from wsl.exe must not stop the script
  $out = & wsl -d Ubuntu-22.04 -u root -e env COLAB_TIMEOUT=$timeout bash "$wslRoot/scripts/colab-wsl.sh" $cmdline 2>$null
  return (($out | Out-String) -replace "`0", "")
}

if ($Stop) { Colab "stop -s gpu"; Colab "usage"; return }

$u = Colab "usage"
if ($u -notmatch "balance") { throw "Not logged in to Colab: run scripts\colab-login.cmd first.`n$u" }
Write-Host ($u -split "`n" | Select-String "balance")

$st = Colab "status -s gpu"
if ($st -notmatch "Status:") { Write-Host "starting a $Gpu runtime..."; Write-Host (Colab "new -s gpu --gpu $Gpu" 300) }

Write-Host (Colab "exec -s gpu --timeout 120 -f $wslRoot/kaggle/colab-launch.py" 200)
$p = Colab "exec -s gpu --timeout 320 -f $wslRoot/kaggle/colab-poll.py" 340
Write-Host $p
$flux = [regex]::Match($p, "flux url : (https://\S+)").Groups[1].Value
$voice = [regex]::Match($p, "voice url: (https://\S+)").Groups[1].Value
if (-not $flux -or -not $voice) { throw "the servers did not come up in time; look at the output above" }

Colab "download -s gpu /content/vskey.txt $wslRoot/backend/storage/voice-key.txt" | Out-Null
Push-Location "$root\backend"
node scripts/set-flux-url.js $flux
node scripts/set-voicestudio.js $voice
node ./node_modules/tsx/dist/cli.mjs scripts/voice-setup.ts --accept-omnivoice-licence --lang $Lang
Pop-Location
Write-Host (Colab "usage")
Write-Host "GPU side is up. Stop it when you are done: powershell -File scripts\gpu-up.ps1 -Stop"
