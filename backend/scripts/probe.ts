// Is the GPU side alive? Asks the FLUX server and the VoiceStudio server the way the app does (through the reachable-address picker, because this PC's
// DNS often returns a dead address for trycloudflare.com names) and prints ONE line of JSON. Exit code 0 = everything asked for is healthy.
//   npx tsx scripts/probe.ts [--flux] [--voice]     (no flag = both)
import "dotenv/config";
import { httpx } from "../src/net/httpx";
import { readImageSettings } from "../src/images/settings";
import { voiceStudioHealth } from "../src/providers/voicestudio";

async function fluxProbe(): Promise<{ ok: boolean; detail: string; url: string }> {
  const { fluxUrl } = readImageSettings();
  if (!fluxUrl) return { ok: false, detail: "no FLUX address is set", url: "" };
  try {
    const r = await httpx(fluxUrl.replace(/\/$/, "") + "/v1/models", {}, 20_000);
    if (r.status === 503) return { ok: false, detail: "model is still loading or not loaded", url: fluxUrl };
    if (r.status !== 200) return { ok: false, detail: `HTTP ${r.status}`, url: fluxUrl };
    const j: any = JSON.parse(r.body.toString("utf-8"));
    return { ok: Array.isArray(j?.data) && j.data.length > 0, detail: "answers", url: fluxUrl };
  } catch (e: any) {
    return { ok: false, detail: String(e?.message || e).slice(0, 160), url: fluxUrl };
  }
}

async function main() {
  const wantFlux = process.argv.includes("--flux") || !process.argv.includes("--voice");
  const wantVoice = process.argv.includes("--voice") || !process.argv.includes("--flux");
  const out: Record<string, unknown> = {};
  let healthy = true;
  if (wantFlux) {
    const f = await fluxProbe();
    out.flux = f;
    healthy = healthy && f.ok;
  }
  if (wantVoice) {
    const v = await voiceStudioHealth();
    out.voice = { ok: v.online && v.keyOk !== false, detail: v.detail, keyOk: v.keyOk, voices: v.voices.length };
    healthy = healthy && v.online && v.keyOk !== false;
  }
  console.log(JSON.stringify({ healthy, ...out }));
  process.exit(healthy ? 0 : 1);
}

main().catch((e) => {
  console.log(JSON.stringify({ healthy: false, error: String(e?.message || e) }));
  process.exit(1);
});
