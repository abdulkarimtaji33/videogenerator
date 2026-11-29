// The GPU side (VoiceStudio and FLUX on a Colab runtime) ends by itself after 25-45 minutes or never starts (L4 unavailable, T4 slow).
// With GPU_AUTOSTART=on a video that finds the speech server down starts scripts/gpu-up.ps1 itself (it falls back from L4 to T4, repairs tunnels,
// writes the new address and key) and waits for it, instead of failing. It is OFF by default because it spends Colab compute units without anyone asking.

import { spawn } from "child_process";
import fs from "fs";
import path from "path";

export const gpuAutostartEnabled = (): boolean => process.env.GPU_AUTOSTART === "on";

export interface GpuDeps {
  health: () => Promise<{ online: boolean; keyOk: boolean | null; detail?: string }>;
  start: () => void | Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  onEvent?: (text: string) => void;
  /** How long to wait for the server to answer after starting (ms). Default 25 minutes: a cold start with model downloads takes 8-15. */
  maxWaitMs?: number;
  pollMs?: number;
  now?: () => number;
}

/** True when the speech server answers with the right key (starting the GPU side when it does not and `start` is allowed). */
export async function ensureVoiceServer(d: GpuDeps): Promise<boolean> {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = d.now ?? Date.now;
  const ok = async () => {
    const h = await d.health();
    return h.online && h.keyOk !== false;
  };
  if (await ok()) return true;
  d.onEvent?.("the speech server is down; starting the GPU side (scripts/gpu-up.ps1)");
  await d.start();
  const t0 = now();
  const maxWait = d.maxWaitMs ?? 25 * 60_000;
  while (now() - t0 < maxWait) {
    await sleep(d.pollMs ?? 30_000);
    if (await ok()) {
      d.onEvent?.("the speech server is back");
      return true;
    }
  }
  d.onEvent?.("the speech server did not come back in time");
  return false;
}

/** Runs scripts/gpu-up.ps1 in the background (its output goes to storage/logs/gpu-up-auto.log). Never throws. */
export function startGpuUp(): void {
  try {
    const root = path.resolve(process.cwd(), "..");
    const logDir = path.join(process.cwd(), "storage", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const out = fs.openSync(path.join(logDir, "gpu-up-auto.log"), "a");
    const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "scripts", "gpu-up.ps1"), "-NoImages", "-StopAfterMinutes", "120"], {
      detached: true,
      stdio: ["ignore", out, out],
      windowsHide: true,
    });
    child.unref();
  } catch {
    /* the wait below simply times out */
  }
}
