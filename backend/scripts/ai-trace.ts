// Writes one readable file with every AI step of a project: the PROMPT sent (rebuilt from the stored inputs with the same code) and the
// RESPONSE the app saved. Usage (in backend/): MYSQL_PORT=3307 node --import tsx scripts/ai-trace.ts <projectId>
// The prompts are rebuilt with the CURRENT code, so they can differ slightly from the text sent at the time (the prompts were improved during the work).
import fs from "fs";
import path from "path";
import { query } from "../src/db";
import { pickProfile } from "../src/niche/profiles";
import { anchorImagePrompt, briefPrompt, buildVideoPrompt, factVerifyPrompt, factsPrompt, scriptPrompt, shotImagePrompt } from "../src/prompts";
import { seoPrompt } from "../src/seo/seo";
import { hookSystemPrompt, hookUserPrompt } from "../src/hooks/engine";
import { REVIEW_SYSTEM } from "../src/script/planReview";
import { system as localizeSystem, userPrompt as localizeUser } from "../src/script/localize";
import { castGenders } from "../src/providers/voices";

const id = Number(process.argv[2]);
const pretty = (v: unknown) => {
  if (v == null) return "(nothing stored)";
  if (typeof v === "string") {
    try {
      return JSON.stringify(JSON.parse(v), null, 2);
    } catch {
      return v;
    }
  }
  return JSON.stringify(v, null, 2);
};
const fence = (t: string, lang = "") => "```" + lang + "\n" + t + "\n```\n";
const out: string[] = [];
const h = (t: string) => out.push(`\n\n---\n\n## ${t}\n`);
const prompt = (title: string, sys: string | null, user: string) => {
  out.push(`### PROMPT: ${title}\n`);
  if (sys !== null) out.push("**System:**\n\n" + fence(sys));
  out.push("**User:**\n\n" + fence(user));
};
const response = (title: string, body: unknown) => out.push(`### RESPONSE (saved): ${title}\n\n` + fence(pretty(body), "json"));

(async () => {
  const [p] = await query<any[]>("SELECT * FROM projects WHERE id = ?", [id]);
  if (!p) throw new Error("no such project");
  const shots = await query<any[]>("SELECT * FROM shots WHERE project_id = ? ORDER BY shot_number", [id]);
  const anchors = await query<any[]>("SELECT * FROM anchors WHERE project_id = ?", [id]);
  const brief = JSON.parse(p.brief_json);
  const facts = JSON.parse(p.facts_json || "[]");
  const hook = JSON.parse(p.hook_json);
  const script = JSON.parse(p.script_json);
  const profile = pickProfile(p.idea_prompt, p.niche || undefined);
  const lang = p.language || "en";

  out.push(`# AI trace of project ${id}: ${p.title}\n`);
  out.push(`Models used for text: \`${p.text_models}\`\n\nNiche: ${p.niche}; format: ${p.format}; language: ${lang}; length: ${p.length_seconds}s; shots: ${p.shot_count}\n`);
  out.push("Prompts below are rebuilt with the current code from the stored inputs; responses are exactly what the app saved. The raw text sent at the time was not logged.\n");

  h("0. The idea you gave");
  out.push(fence(p.idea_prompt));

  h("1. Brief (characters, style, story promise)");
  const bp = briefPrompt({ idea: p.idea_prompt, profile, format: p.format, lengthSeconds: p.length_seconds });
  prompt("brief", bp.system, bp.user);
  response("brief", p.brief_json);

  h("2. Facts");
  const fp = factsPrompt({ idea: p.idea_prompt, brief, profile });
  prompt("facts", fp.system, fp.user);
  response("verified facts", p.facts_json);
  try {
    const vp = factVerifyPrompt(facts);
    prompt("fact verification", vp.system, vp.user);
  } catch { /* none */ }

  h("3. Hook");
  const hctx = { topic: p.idea_prompt, format: p.format, niche: p.niche, title: p.title, language: "English", facts: facts.map((f: any) => f.claim) };
  prompt("hook candidates", hookSystemPrompt(p.format), hookUserPrompt(hctx as any));
  response("chosen hook", p.hook_json);

  h("4. SEO (title, description, tags)");
  const sp = seoPrompt({ idea: p.idea_prompt, brief, hookLine: hook.line, facts, language: lang === "hi" ? "Hindi" : lang === "ur" ? "Urdu" : "English" });
  prompt("seo", sp.system, sp.user);
  response("seo", p.seo_json);

  h("5. Script (English, before translation)");
  const sc = scriptPrompt({ idea: p.idea_prompt, brief, profile, facts, hook, format: p.format, shotCount: p.shot_count });
  prompt("script", sc.system, sc.user);
  response("script as saved (after review rounds and translation)", p.script_json);

  h("6. Plan review (the model that reads the plan and the repairs it made)");
  prompt("review (system prompt only; the user message is the whole plan as JSON, see the saved script above)", REVIEW_SYSTEM, "Here is the plan to review:\n<the script above, as JSON, with the brief and the language>");
  response("plan review report (rounds, issues, changes, what stayed open)", p.plan_review_json);
  response("hook/script review (first reviewer)", p.review_json);

  h("7. Translation to " + lang);
  try {
    const chars = brief.anchors.filter((a: any) => a.kind === "character");
    const genders = castGenders(chars.map((a: any) => ({ key: a.key, gender: a.gender })));
    const cast = chars.map((a: any) => ({ key: a.key, name: a.name, gender: genders[a.key] }));
    prompt("translation (system)", localizeSystem(lang, cast), localizeUser(script.shots.slice(0, 10)));
  } catch (e) {
    out.push(`(translation prompt could not be rebuilt: ${(e as Error).message})\n`);
  }
  out.push("### RESPONSE (saved): the Hindi lines per shot\n\n" + fence(shots.map((s) => `shot ${s.shot_number} [${s.speaker}]\n  hindi:  ${s.narration_text}\n  roman:  ${s.caption_text}\n  english:${s.narration_en}`).join("\n\n")));

  h("8. Character reference images (FLUX prompts)");
  for (const a of anchors) {
    const spec = brief.anchors.find((x: any) => x.key === a.key);
    if (spec) prompt(`anchor ${a.key} (rebuilt now)`, null, anchorImagePrompt(spec, brief));
    out.push(`Stored prompt used at the time:\n\n` + fence(String(a.image_prompt || a.prompt || "(not stored)")));
  }

  h("9. Shot images (FLUX) and video prompts (Veo in Flow)");
  for (const s of shots) {
    out.push(`### Shot ${s.shot_number}: ${s.title}\n`);
    out.push("**Image prompt stored:**\n\n" + fence(String(s.image_prompt)));
    out.push("**Video prompt stored (sent to Flow):**\n\n" + fence(String(s.video_prompt)));
    const sh = script.shots[s.shot_number - 1];
    if (sh) {
      out.push("**Image prompt rebuilt now:**\n\n" + fence(shotImagePrompt(sh, brief)));
      out.push("**Video prompt rebuilt now:**\n\n" + fence(buildVideoPrompt({ shot: sh, brief, continuing: !!s.continues_previous })));
    }
  }

  h("10. Edit plan and its review (the director)");
  response("edit plan", p.edit_json);
  response("edit review", p.edit_review_json);

  h("11. Quality check report");
  response("QA", p.qa_report);

  const dir = path.join(process.cwd(), "storage", "shorts", `project-${id}`, "review");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "ai-trace.md");
  fs.writeFileSync(file, out.join("\n"), "utf-8");
  console.log(file, fs.statSync(file).size, "bytes");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
