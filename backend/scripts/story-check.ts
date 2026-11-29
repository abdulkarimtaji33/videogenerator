// Real check of the story script: runs an idea through the app's own brief, hook and script steps (Gemini or whatever Settings says) and prints each shot.
//   npx tsx scripts/story-check.ts "<idea>"
import "dotenv/config";
import { generateText } from "../src/openai";
import { pickProfile } from "../src/niche/profiles";
import { briefPrompt } from "../src/prompts";
import { BriefSchema, generateScript, jsonStep } from "../src/nichePipeline";
import { generateHooks } from "../src/hooks/engine";

(async () => {
  const idea = process.argv[2] || "Two friendly stylised robot friends, Gudiya and Bholu, discover a tiny talking lantern in a quiet village market at night. The lantern grants one small wish but warns it always comes with a funny surprise. A warm, funny story with a sweet twist ending. The two characters talk to each other.";
  const profile = pickProfile(idea, "character_series");
  const bp = briefPrompt({ idea, profile, format: "short", lengthSeconds: 48 });
  const b: any = await jsonStep(generateText, bp.system, bp.user, BriefSchema);
  const brief: any = { ...b, niche: profile.id, format: "short", lengthSeconds: 48 };
  const hooks = await generateHooks({ topic: idea, format: "short", niche: profile.id, title: brief.promise, facts: [] });
  const hook = { type: hooks.best.type as string, line: hooks.best.line, visual: hooks.best.visual };
  console.log("PROMISE:", brief.promise, "\nHOOK:", hook.line, "\n");
  const script: any = await generateScript({ idea, brief, profile, facts: [], hook, format: "short", lengthSeconds: 48 });
  for (const s of script.shots) console.log(`#${s.index} [${s.role}] link=${s.link} cont=${s.continuesPrevious}\n  SAY: ${s.narration}\n  SHOW: ${s.visual}\n`);
  process.exit(0);
})().catch((e) => { console.error("FAILED:", e?.message || e); process.exit(1); });
