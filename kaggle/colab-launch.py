# Runs INSIDE the Colab runtime (sent by scripts/gpu-up.ps1 with `colab exec`): downloads the launchers from GitHub and starts the servers that are
# needed, detached. gpu-up.ps1 puts a line `NEED = [...]` in front of this file; without it both servers are started.
#   NEED = ["flux", "voice"]   (either or both)    RELAUNCH = True  also stops an old copy of that server first (used by -Ensure)
import os, subprocess, time, urllib.request

try:
    NEED
except NameError:
    NEED = ["flux", "voice"]
try:
    RELAUNCH
except NameError:
    RELAUNCH = False

B = "https://raw.githubusercontent.com/abdulkarimtaji33/videogenerator/main/kaggle/"
FILES = {"flux": ("flux-server.sh", "f.sh", "flux.log", "/content/flux"), "voice": ("voicestudio-server.sh", "v.sh", "vs.log", "/content/vs")}


def fetch(name, dest):
    last = None
    for _ in range(5):
        try:
            urllib.request.urlretrieve(B + name, "/content/" + dest)
            return
        except Exception as e:  # GitHub raw can fail now and then
            last = e
            time.sleep(3)
    raise last


def sh(cmd):
    subprocess.run(cmd, shell=True, capture_output=True)


started = []
for i, key in enumerate([k for k in ("flux", "voice") if k in NEED]):
    script, dest, log, _ = FILES[key]
    fetch(script, dest)
    if RELAUNCH:
        # "[/]content/..." matches the target but not the shell that runs this very command (a plain pkill -f pattern kills its own parent shell)
        sh(f"pkill -f '[/]content/{dest}'")
        if key == "flux":
            sh("pkill -f '[s]d-server'")
        time.sleep(2)
    if i:
        time.sleep(25)  # two quick tunnels asked for at the same moment are the likeliest to be refused: stagger them
    subprocess.Popen(["bash", "/content/" + dest], stdout=open("/content/" + log, "w"), stderr=subprocess.STDOUT, start_new_session=True)
    started.append(key)
print("started", started, time.strftime("%H:%M:%S"))
print(subprocess.run("nvidia-smi --query-gpu=name,compute_cap,memory.total --format=csv,noheader", shell=True, capture_output=True, text=True).stdout)
