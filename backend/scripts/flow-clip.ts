// Real test of the Google Flow worker: makes ONE clip (about 10 credits with Veo 3.1 - Lite) and saves it.
//   npx tsx scripts/flow-clip.ts "<prompt>" [startFrame.png] [out.mp4]
// Needs the one-time sign-in (scripts/flow-login.cmd).
import path from "path";
import { generateOnFlow, closeFlowBrowser } from "../src/providers/googleFlowWorker";
import { probe } from "../src/shorts/ffmpeg";

async function main() {
  const prompt = process.argv[2] || "A small friendly robot waves at the camera in a quiet village market at night, warm lantern light, gentle camera push-in. No text.";
  const startFrame = process.argv[3] && process.argv[3] !== "-" ? path.resolve(process.argv[3]) : undefined;
  const outFile = path.resolve(process.argv[4] || path.join("storage", "bench", "flow-clip.mp4"));
  const t0 = Date.now();
  const r = await generateOnFlow({ prompt, outFile, startFrame, aspect: "9:16", seconds: 8, onStatus: (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${m}`) });
  const info = await probe(r.file);
  console.log(`done in ${Math.round((Date.now() - t0) / 1000)} s: ${r.file} (${info.width}x${info.height}, ${info.duration.toFixed(1)} s)`);
}

main()
  .catch((e) => {
    console.error("FAILED:", e?.message || e);
    process.exitCode = 1;
  })
  .finally(() => closeFlowBrowser().then(() => process.exit()));
