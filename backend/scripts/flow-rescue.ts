// Rescue for a clip that Flow already made (and charged for) but whose download failed: finds the clip in the Flow project by its title, downloads it
// and records it on the shot, so the video step goes on with the next shot instead of making (and paying for) the clip again.
//   npx tsx scripts/flow-rescue.ts <projectId> <shotNumber> "<part of the clip's title in Flow>"
import "dotenv/config";
import path from "path";
import { query } from "../src/db";
import { closeFlowBrowser, downloadExistingClip } from "../src/providers/googleFlowWorker";
import { probe } from "../src/shorts/ffmpeg";

async function main() {
  const [id, shot, title] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]];
  if (!id || !shot || !title) throw new Error('usage: flow-rescue.ts <projectId> <shotNumber> "<title part>"');
  const rel = `${id}/clips/shot-${shot}.mp4`;
  const out = path.join(process.cwd(), "storage", "generated", String(id), "clips", `shot-${shot}.mp4`);
  const t0 = Date.now();
  await downloadExistingClip(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), out);
  const info = await probe(out);
  console.log(`downloaded in ${Math.round((Date.now() - t0) / 1000)} s: ${out} (${info.width}x${info.height}, ${info.duration.toFixed(1)} s)`);
  await query("UPDATE shots SET video_path = ?, provider = 'google-flow', status = 'done', error_message = NULL WHERE project_id = ? AND shot_number = ?", [rel, id, shot]);
  console.log(`recorded on shot ${shot} of project ${id}`);
}

main()
  .catch((e) => {
    console.error("FAILED:", e?.message || e);
    process.exitCode = 1;
  })
  .finally(() => closeFlowBrowser().then(() => process.exit()));
