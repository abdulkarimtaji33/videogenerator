// Real run of the plan review on a project that already has a plan: loads its brief, hook, title, script and lines from the database, runs the
// review with the real text model and prints the issues, the repairs and the repaired shots. Nothing is saved unless you pass --save.
//   npx tsx scripts/plan-review-check.ts 15 [--save] [--repairs 2]
import "dotenv/config";
import { query } from "../src/db";
import { textUsage } from "../src/openai";
import { jsonStep, MAX_SHOT_WORDS, reviewAsk } from "../src/nichePipeline";
import { pickProfile } from "../src/niche/profiles";
import { buildPackage, reviewPlan, type PlanContext } from "../src/script/planReview";
import { maxSpokenWords } from "../src/script/localize";

const wc = (t: string) => t.split(/\s+/).filter(Boolean).length;

async function main() {
  const id = Number(process.argv[2]);
  const save = process.argv.includes("--save");
  const repairs = Number(process.argv[process.argv.indexOf("--repairs") + 1]) || 2;
  const [p] = await query<any[]>("SELECT * FROM projects WHERE id = ?", [id]);
  if (!p) throw new Error(`no project ${id}`);
  const language = p.language || "en";
  const ctx: PlanContext = {
    kind: pickProfile(p.idea_prompt, p.niche || undefined).structure === "story" ? "story" : "explainer",
    idea: p.idea_prompt,
    language,
    format: p.format === "long" ? "long" : "short",
    lengthSeconds: Number(p.length_seconds) || 48,
    brief: JSON.parse(p.brief_json),
    hook: JSON.parse(p.hook_json),
    seo: { title: p.chosen_title || p.title || "", description: p.description || "", tags: p.tags ? JSON.parse(p.tags) : [] },
    script: JSON.parse(p.script_json),
  };
  console.log(`project ${id} | ${language} | ${ctx.script.shots.length} shots | package ${JSON.stringify(buildPackage(ctx)).length} characters`);
  const used = new Set<string>();
  const t0 = Date.now();
  const { ctx: after, report } = await textUsage.run(used, () =>
    reviewPlan({
      ctx,
      ask: process.argv.includes("--raw") ? async (s, u) => { const r = await reviewAsk()(s, u); console.log("RAW REPLY: " + r.slice(0, 4000)); return r; } : reviewAsk(),
      step: jsonStep,
      fits: (s) => (s.spoken ? wc(s.spoken) <= maxSpokenWords(language) : wc(s.narration) <= MAX_SHOT_WORDS),
      maxRepairs: repairs,
    })
  );
  console.log(`\nmodel(s): ${[...used].join(" + ")} | ${Math.round((Date.now() - t0) / 1000)} s | rounds ${report.rounds} | score ${report.score} | passed ${report.passed}${report.unavailable ? ` | UNAVAILABLE: ${report.error}` : ""}`);
  console.log("summary:", report.summary);
  for (const h of report.history) {
    console.log(`\n--- round ${h.round}: score ${h.score}, verdict ${h.verdict}, ${h.issues.length} issue(s)`);
    for (const i of h.issues) console.log(`  [${i.severity}] ${i.area}${i.shot ? ` shot ${i.shot}` : ""}: ${i.problem}${i.fix ? `\n      fix: ${i.fix}` : ""}`);
  }
  if (report.changes.length) console.log("\nCHANGES:\n  " + report.changes.join("\n  "));
  if (report.rejected.length) console.log("\nREFUSED:\n  " + report.rejected.join("\n  "));
  if (report.changes.length) {
    console.log("\nSHOTS AFTER REPAIR:");
    for (const s of after.script.shots) console.log(`#${s.index} (${s.speaker ?? "narrator"}) cont=${s.continuesPrevious} link=${s.link}\n  SAY: ${s.spoken ?? s.narration}\n  SHOW: ${s.visual}`);
  }
  if (save) {
    await query("UPDATE projects SET plan_review_json = ? WHERE id = ?", [JSON.stringify(report), id]);
    console.log("\nreport saved on the project (the plan itself was not changed)");
  }
  process.exit(0);
}

main().catch((e) => {
  console.error("FAILED:", e?.message || e);
  process.exit(1);
});
