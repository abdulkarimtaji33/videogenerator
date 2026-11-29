# Runs INSIDE the Colab runtime (sent by scripts/gpu-up.ps1 with `colab exec --timeout`): waits until the servers that are needed have a public address
# (or the time is up), saves the generated voice key to /content/vskey.txt (never printed) and prints machine-readable lines. It always ends with a
# report, also when only one server came up, so the caller can decide (retry a server, go on with voice only, try another GPU).
#   NEED = ["flux", "voice"]   WAIT = seconds (default 270)
import re, time

try:
    NEED
except NameError:
    NEED = ["flux", "voice"]
try:
    WAIT
except NameError:
    WAIT = 270


def rd(p):
    try:
        return open(p).read()
    except Exception:
        return ""


def urls(text, name):
    return re.findall(name + r"_PUBLIC_URL=(https://\S+)", text)


t0 = time.time()
while True:
    f, v = rd("/content/flux.log"), rd("/content/vs.log")
    fu, vu = urls(f, "FLUX"), urls(v, "VOICESTUDIO")
    done = all([("flux" not in NEED) or fu, ("voice" not in NEED) or vu])
    if done or time.time() > t0 + WAIT:
        break
    time.sleep(8)

k = re.findall(r"VOICESTUDIO_KEY_GENERATED=(\S+)", v)
if k:
    open("/content/vskey.txt", "w").write(k[-1])

print("flux url :", fu[-1] if fu else None)
print("voice url:", vu[-1] if vu else None)
print("key saved:", bool(k))
print("flux local up:", "sd-server is up" in f, "| voice local up:", "VoiceStudio is up" in v)
print("flux tunnel failing:", len(re.findall(r"gave no address|retry \d+/10: start_tunnel|no tunnel", f)) >= 2, "| voice tunnel failing:", len(re.findall(r"gave no address|retry \d+/10: start_tunnel|no tunnel", v)) >= 2)
m = re.findall(r"tunnel provider: (\w+)", f)
print("flux tunnel provider:", m[-1] if m else None, "| voice tunnel provider:", (re.findall(r"tunnel provider: (\w+)", v) or [None])[-1])
print("--- flux tail"); print("\n".join(f.strip().splitlines()[-5:])[:600])
print("--- voice tail"); print("\n".join(re.sub(r"KEY_GENERATED=\S+", "KEY_GENERATED=***", v).strip().splitlines()[-5:])[:600])
