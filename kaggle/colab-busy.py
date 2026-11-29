# Runs INSIDE the Colab runtime (sent by scripts/gpu-keepalive.ps1): keeps the kernel genuinely BUSY for about 5 minutes and prints a line every 25 s.
# A one-line ping every few minutes did not stop Colab from ending the runtime after 25 to 45 minutes; a kernel that is running a cell is "active".
import time

end = time.time() + 290
while time.time() < end:
    time.sleep(25)
    print("busy", int(end - time.time()), flush=True)
print("busy done", flush=True)
