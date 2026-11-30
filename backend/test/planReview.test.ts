// Plan review: the logic around the model. NOTE: the model is replaced by canned replies here ONLY to test the control flow (rounds, repairs, failure
// handling) and the validation of repairs, which a real model cannot be made to produce on demand. What the real model finds is checked with real
// calls by backend/scripts/plan-review-check.ts.
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { CreativeBrief, Script, ScriptShot } from "../src/niche/types";
import { applyPatch, autoFix, buildPackage, deriveIssues, deterministicIssues, reviewPlan, type PlanContext } from "../src/script/planReview";

const brief: CreativeBrief = {
  niche: "character_series",
  format: "short",
  lengthSeconds: 24,
  promise: "Two robots find a talking lantern.",
  audience: "kids",
  subjectMode: "cast",
  anchors: [
    { key: "gudiya", kind: "character", name: "Gudiya", lockedFeatures: "teal dome head, cyan visor eyes", needsReference: true, gender: "female" },
    { key: "bholu", kind: "character", name: "Bholu", lockedFeatures: "orange boxy body, yellow round eyes", needsReference: true, gender: "male" },
    { key: "lantern", kind: "object", name: "Lantern", lockedFeatures: "small brass oil lantern with scrollwork", needsReference: true },
  ],
  styleBible: "3D animated feature film style, warm volumetric night lighting, vertical 9:16 framing.",
  tone: "warm and funny",
  avoid: [],
};

const shot = (index: number, over: Partial<ScriptShot> = {}): ScriptShot => ({
  index,
  role: index === 1 ? "hook" : "body",
  link: index === 1 ? null : "therefore",
  narration: `English line ${index}`,
  visual: `A tracking shot follows Gudiya and Bholu through the quiet night market, scene ${index}.`,
  anchorKeys: ["gudiya", "bholu"],
  continuesPrevious: index > 1,
  spoken: `हिंदी पंक्ति ${index}`,
  roman: `hindi pankti ${index}`,
  speaker: "gudiya",
  ...over,
});

const script: Script = { format: "short", promise: brief.promise, hook: { type: "x", line: "hook", visual: "v" }, shots: [shot(1), shot(2), shot(3)] } as Script;
const ctx: PlanContext = {
  kind: "story",
  idea: "Two robots find a talking lantern that grants a wish.",
  language: "hi",
  format: "short",
  lengthSeconds: 24,
  brief,
  hook: { type: "x", line: "hook", visual: "v" },
  seo: { title: "Lantern wish", description: "Two robots and a lantern.", tags: ["robots"] },
  script,
};
const fitsAll = () => true;

describe("buildPackage", () => {
  it("hands the reviewer everything: idea, anchors with their reference prompts, speakers, lines, captions and the exact image and video prompts", () => {
    const pkg = buildPackage(ctx);
    expect(pkg.idea).toContain("talking lantern");
    expect(pkg.titleAndDescription?.title).toBe("Lantern wish");
    expect(pkg.allowedSpeakers).toEqual(["narrator", "gudiya", "bholu"]);
    expect(pkg.anchors).toHaveLength(3);
    expect(pkg.anchors[0].referenceImagePrompt.length).toBeGreaterThan(20);
    expect(pkg.shots).toHaveLength(3);
    expect(pkg.shots[1].imagePrompt).toContain("Gudiya (teal dome head");
    expect(pkg.shots[1].videoPrompt).toContain("Continuing the same shot from the start frame");
    expect(pkg.shots[0].videoPrompt).toContain("Audio: natural ambient sound only");
    expect(pkg.shots[1].captionInRomanLetters).toBe("hindi pankti 2");
  });
});

describe("applyPatch", () => {
  it("applies a rewritten visual and the prompts follow from it", () => {
    const r = applyPatch(ctx, { shots: [{ index: 2, visual: 'A slow push-in shows the "lantern" winking at both robots on the wooden stall.' }], anchors: [], note: "" }, fitsAll);
    expect(r.changes).toContain("shot 2: visual");
    expect(r.ctx.script.shots[1].visual).not.toContain('"');
    expect(buildPackage(r.ctx).shots[1].imagePrompt).toContain("winking");
  });
  it("refuses a speaker that is not allowed, a Devanagari Roman caption, an unknown anchor key and a line that does not fit", () => {
    const r = applyPatch(
      ctx,
      { shots: [{ index: 2, speaker: "robot9", roman: "नमस्ते", anchorKeys: ["nobody"] }, { index: 3, spoken: "बहुत लंबी पंक्ति" }], anchors: [], note: "" },
      (s) => !(s.spoken ?? "").includes("लंबी")
    );
    expect(r.rejected.join(" | ")).toMatch(/robot9.*not an allowed speaker/);
    expect(r.rejected.join(" | ")).toMatch(/plain Roman letters/);
    expect(r.rejected.join(" | ")).toMatch(/anchorKeys/);
    expect(r.rejected.join(" | ")).toMatch(/does not fit 8 seconds/);
    expect(r.ctx.script.shots[1].speaker).toBe("gudiya");
    expect(r.ctx.script.shots[2].spoken).toBe("हिंदी पंक्ति 3");
  });
  it("lets an object that must talk become a character, and then a speaker", () => {
    const r = applyPatch(ctx, { shots: [{ index: 2, speaker: "lantern" }], anchors: [{ key: "lantern", kind: "character", gender: "neutral" }], note: "" }, fitsAll);
    expect(r.ctx.brief.anchors.find((a) => a.key === "lantern")?.kind).toBe("character");
    expect(r.ctx.script.shots[1].speaker).toBe("lantern");
    expect(ctx.brief.anchors.find((a) => a.key === "lantern")?.kind).toBe("object"); // the original is not mutated
  });
  it("keeps shot 1 free of link and continuity, and does not touch the original plan", () => {
    const r = applyPatch(ctx, { shots: [{ index: 1, continuesPrevious: true, link: "but" }], anchors: [], note: "" }, fitsAll);
    expect(r.ctx.script.shots[0].continuesPrevious).toBe(false);
    expect(r.ctx.script.shots[0].link).toBeNull();
    expect(r.changes).toHaveLength(0);
  });
  it("changes the title and description only within sane limits", () => {
    const r = applyPatch(ctx, { shots: [], anchors: [], title: "A".repeat(150), description: "Two robots and a lantern share a warm, funny night.", note: "" }, fitsAll);
    expect(r.ctx.seo?.title).toBe("Lantern wish");
    expect(r.ctx.seo?.description).toContain("warm, funny night");
  });
});

describe("deriveIssues", () => {
  it("turns beats the reviewer could not find into issues, and an unmet requirement into a block", () => {
    const issues = deriveIssues(
      {
        setup: { shot: 1, shownOnScreen: true, evidence: "lantern" },
        startingEvent: { shot: null, shownOnScreen: null, evidence: "" },
        choiceOrWish: { shot: 3, shownOnScreen: false, evidence: "said only" },
        twist: { shot: 5, shownOnScreen: true, evidence: "x" },
        ending: { shot: 6, shownOnScreen: true, evidence: "x" },
        complication: { shot: 4, shownOnScreen: true, evidence: "x" },
        ideaRequirements: [{ requirement: "the lantern warns them", met: false, evidence: "never said" }],
        placeByShot: [],
        placeChanges: [{ fromShot: 3, toShot: 4, justifiedByStory: false, note: "market to street" }],
      },
      "story"
    );
    const text = issues.map((i) => `${i.severity}:${i.problem}`).join("\n");
    expect(text).toMatch(/block:No shot of the plan shows the event that starts the story/);
    expect(text).toMatch(/block:.*only said in words in shot 3/);
    expect(text).toMatch(/block:The idea asks for "the lantern warns them"/);
    expect(text).toMatch(/fix:The place changes between shot 3 and shot 4/);
  });
  it("adds nothing for an explainer or when there is no story check", () => {
    expect(deriveIssues(undefined, "story")).toEqual([]);
    expect(deriveIssues({ ideaRequirements: [{ requirement: "x", met: false, evidence: "" }], placeByShot: [], placeChanges: [] } as any, "explainer")).toEqual([]);
  });
});

describe("deterministicIssues (no model involved)", () => {
  it("finds a repeated word, a line outside the native script and a bad Roman caption", () => {
    const bad: PlanContext = {
      ...ctx,
      script: {
        ...script,
        shots: [
          shot(1, { spoken: "एक ऐसा जादुई तोहफा", roman: "ek aisa jadui jadui tohfa" }),
          shot(2, { spoken: "this is English", roman: "this is English" }),
          shot(3, { spoken: "नमस्ते दोस्तो", roman: "नमस्ते दोस्तो" }),
        ],
      } as Script,
    };
    const text = deterministicIssues(bad).map((i) => `${i.shot}:${i.problem}`).join("\n");
    expect(text).toMatch(/1:The caption repeats a word that the spoken line says only once/);
    expect(text).toMatch(/2:The spoken line is not written in the native script/);
    expect(text).toMatch(/3:The Roman caption contains characters that are not plain Roman letters/);
  });
  it("finds nothing in a clean plan and ignores English videos' script rules", () => {
    expect(deterministicIssues(ctx)).toEqual([]);
    expect(deterministicIssues({ ...ctx, language: "en", script: { ...script, shots: [shot(1, { spoken: undefined, roman: undefined, narration: "A calm line." })] } as Script })).toEqual([]);
  });
});

// A step that parses the canned reply the way jsonStep does, without any model.
const stepOf = async <T>(ask: (s: string, u: string) => Promise<string>, system: string, user: string, schema: z.ZodType<T>): Promise<T> => schema.parse(JSON.parse(await ask(system, user)));
const pass = JSON.stringify({ verdict: "pass", score: 92, summary: "fine", issues: [] });
const fixIssue = JSON.stringify({ verdict: "fix", score: 60, summary: "bad ending", issues: [{ shot: 3, area: "story", severity: "fix", problem: "the ending restarts", fix: "end warmly" }] });
const rewriteShot3 = JSON.stringify({ shots: [{ index: 3, visual: "A slow push-in shows both robots laughing beside the lantern on the market stall.", narration: "They laugh together.", spoken: "दोनों साथ हँस पड़े", roman: "dono saath hans pade" }], anchors: [], note: "warm ending" });

describe("reviewPlan control flow", () => {
  it("passes in one round when nothing is wrong", async () => {
    const r = await reviewPlan({ ctx, ask: async () => pass, step: stepOf, fits: fitsAll });
    expect(r.report.passed).toBe(true);
    expect(r.report.rounds).toBe(1);
    expect(r.report.score).toBe(92);
  });
  it("repairs, then passes on the second round", async () => {
    const replies = [fixIssue, rewriteShot3, pass];
    const r = await reviewPlan({ ctx, ask: async () => replies.shift() as string, step: stepOf, fits: fitsAll });
    expect(r.report.passed).toBe(true);
    expect(r.report.rounds).toBe(2);
    expect(r.report.changes[0]).toMatch(/round 1: shot 3: visual, narration, spoken, roman/);
    expect(r.ctx.script.shots[2].spoken).toBe("दोनों साथ हँस पड़े");
  });
  it("stops when a repair changes nothing and keeps the open issues in the report", async () => {
    const replies = [fixIssue, JSON.stringify({ shots: [], anchors: [], note: "" })];
    const r = await reviewPlan({ ctx, ask: async () => replies.shift() as string, step: stepOf, fits: fitsAll });
    expect(r.report.passed).toBe(false);
    expect(r.report.remaining[0].problem).toMatch(/restarts/);
  });
  it("never throws: a model that fails is recorded as unavailable and the plan is returned unchanged", async () => {
    const r = await reviewPlan({ ctx, ask: async () => "this is not json", step: stepOf, fits: fitsAll });
    expect(r.report.unavailable).toBe(true);
    expect(r.report.passed).toBe(false);
    expect(r.ctx.script.shots).toEqual(ctx.script.shots);
  });
  it("keeps the repairs of an earlier round when a later round fails", async () => {
    const replies = [fixIssue, rewriteShot3, "broken"];
    const r = await reviewPlan({ ctx, ask: async () => replies.shift() as string, step: stepOf, fits: fitsAll });
    expect(r.report.unavailable).toBe(true);
    expect(r.ctx.script.shots[2].spoken).toBe("दोनों साथ हँस पड़े");
  });
  it("a story beat the reviewer could not find caps the score and forces a fix even when it says pass", async () => {
    const lying = JSON.stringify({ verdict: "pass", score: 100, summary: "great", issues: [], storyCheck: { startingEvent: { shot: null, shownOnScreen: null, evidence: "" } } });
    const r = await reviewPlan({ ctx, ask: async () => lying, step: stepOf, fits: fitsAll, maxRepairs: 0 });
    expect(r.report.passed).toBe(false);
    expect(r.report.score).toBeLessThan(70);
    expect(r.report.remaining.some((i) => i.severity === "block")).toBe(true);
  });
});

describe("autoFix and the story checks in code", () => {
  const withShots = (shots: ScriptShot[]): PlanContext => ({ ...ctx, script: { ...script, shots } });
  it("removes a word only from a caption that repeats it while the voice says it once, and records it", () => {
    const r = autoFix(withShots([shot(1, { spoken: "एक जादुई लालटेन", roman: "ek jaadui jaadui lalten", narration: "a magic lantern" })]));
    expect(r.ctx.script.shots[0].roman).toBe("ek jaadui lalten");
    expect(r.ctx.script.shots[0].spoken).toBe("एक जादुई लालटेन");
    expect(r.changes.length).toBe(1);
  });
  it("never touches a doubled word that the spoken line has too (correct Hindi/Urdu, English)", () => {
    const sh = shot(1, { spoken: "वह धीरे धीरे चला", roman: "wah dheere dheere chala", narration: "he walked very very slowly" });
    const r = autoFix(withShots([sh]));
    expect(r.changes).toEqual([]);
    expect(r.ctx.script.shots[0].spoken).toBe("वह धीरे धीरे चला");
    expect(r.ctx.script.shots[0].roman).toBe("wah dheere dheere chala");
    expect(r.ctx.script.shots[0].narration).toBe("he walked very very slowly");
  });
  it("leaves a clean plan untouched", () => {
    const r = autoFix(ctx);
    expect(r.changes).toEqual([]);
    expect(r.ctx).toBe(ctx);
  });
  it("flags a viewer-question hook and a moral last line in a story", () => {
    const issues = deterministicIssues(withShots([shot(1, { narration: "Ever wanted a magical wish?" }), shot(2), shot(3, { narration: "The best wishes turn silly moments into friendship." })]));
    expect(issues.some((i) => i.shot === 1 && /question to the viewer/.test(i.problem))).toBe(true);
    expect(issues.some((i) => i.shot === 3 && /moral/.test(i.problem))).toBe(true);
  });
  it("does not flag a story hook that starts the story", () => {
    const issues = deterministicIssues(withShots([shot(1, { narration: "The lantern on the stall started whispering." }), shot(2), shot(3, { narration: "Frogs everywhere, and Bholu laughs." })]));
    expect(issues.filter((i) => /question|moral/.test(i.problem))).toEqual([]);
  });
});

import { blocksVideo } from "../src/nichePipeline";
describe("blocksVideo", () => {
  it("lets taste-level language notes through but stops on code-checked ones and story problems", () => {
    expect(blocksVideo({ area: "language", problem: "The Hindi word chosen is less natural." })).toBe(false);
    expect(blocksVideo({ area: "language", problem: 'The line repeats the word "x" twice in a row.' })).toBe(true);
    expect(blocksVideo({ area: "story", problem: "Anything" })).toBe(true);
    expect(blocksVideo({ area: "language", problem: "The Hindi line leaves out that they laughed." })).toBe(true);
    expect(blocksVideo({ area: "language", problem: "The spoken line omits the laughing from the English line." })).toBe(true);
  });
});

describe("ending must add something new", () => {
  it("flags a last shot that only restates the twist, and passes one that adds a new beat", () => {
    const base = { shot: 5, shownOnScreen: true, evidence: "x" };
    const mk = (endingNewThing: any) => ({ setup: { ...base, shot: 1 }, startingEvent: { ...base, shot: 1 }, choiceOrWish: { ...base, shot: 3 }, complication: { ...base, shot: 2 }, twist: { ...base, shot: 4 }, ending: base, endingNewThing, ideaRequirements: [], placeByShot: [], placeChanges: [] });
    const bad = deriveIssues(mk({ newThing: "nothing", addsNew: false }) as any, "story");
    expect(bad.some((i) => i.severity === "fix" && /only restates the twist/.test(i.problem) && i.shot === 5)).toBe(true);
    const good = deriveIssues(mk({ newThing: "the lantern sneezes one last frog onto Dadaji's head", addsNew: true }) as any, "story");
    expect(good.some((i) => /only restates/.test(i.problem))).toBe(false);
  });
});
