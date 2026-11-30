// Plan review: ONE AI model reads EVERYTHING that was generated before any media is made (the idea, brief and anchors, hook, title and description,
// every shot's lines, captions and speakers, and the exact image prompt and video prompt of every shot), reports what is wrong, repairs it in a
// few rounds with small validated edits, and leaves a report on the project. It never looks at pictures, clips or audio: those do not exist yet.
//
// The image and video prompts are built by code from each shot's "visual", the style line and the anchors (prompts.ts), so a prompt problem is
// repaired by editing the shot's visual, an anchor's locked features or the style line; the prompts are then rebuilt from the repaired text.
// A review that cannot run (the model is down, the reply is not JSON) never blocks the project: it is recorded as "unavailable".

import { z } from "zod";
import type { CreativeBrief, Script, ScriptShot } from "../niche/types";
import { anchorImagePrompt, buildVideoPrompt, shotImagePrompt } from "../prompts";

type Ask = (system: string, user: string) => Promise<string>;
type JsonStep = <T>(ask: Ask, system: string, user: string, schema: z.ZodType<T>) => Promise<T>;

export const ISSUE_AREAS = ["story", "continuity", "prompts", "dialogue", "language", "safety", "timing", "packaging"] as const;
export type IssueArea = (typeof ISSUE_AREAS)[number];

const IssueSchema = z.object({
  shot: z.number().int().nullish().transform((v) => v ?? null),
  area: z.enum(ISSUE_AREAS).catch("story"),
  severity: z.enum(["block", "fix", "note"]).catch("note"),
  problem: z.string().default(""),
  fix: z.string().nullish().transform((v) => v ?? ""),
});
export type PlanIssue = z.infer<typeof IssueSchema>;

/** One story beat with the proof the reviewer must give: the shot that carries it and whether it is SHOWN on screen (not only said). */
const Beat = z.object({
  shot: z.number().int().nullish().transform((v) => v ?? null),
  shownOnScreen: z.boolean().nullish().transform((v) => v ?? null),
  evidence: z.string().nullish().transform((v) => v ?? ""),
});

/** The reviewer fills this in BEFORE it judges, so a verdict has to rest on evidence (a plain "looks good" was the failure of the first version). */
const StoryCheckSchema = z.object({
  setup: Beat.optional(),
  startingEvent: Beat.optional(),
  choiceOrWish: Beat.optional(),
  complication: Beat.optional(),
  twist: Beat.optional(),
  ending: Beat.optional(),
  /** What the LAST shot shows or says that the shot before it did not. The reviewer must name it; "nothing" means the ending only restates the twist. */
  endingNewThing: z.object({ newThing: z.string().nullish().transform((v) => v ?? ""), addsNew: z.boolean().catch(true) }).optional(),
  ideaRequirements: z
    .array(z.object({ requirement: z.string().default(""), met: z.boolean().catch(false), evidence: z.string().nullish().transform((v) => v ?? "") }))
    .default([]),
  placeByShot: z.array(z.string()).default([]),
  placeChanges: z
    .array(z.object({ fromShot: z.number().int(), toShot: z.number().int(), justifiedByStory: z.boolean().catch(false), note: z.string().nullish().transform((v) => v ?? "") }))
    .default([]),
});
export type StoryCheck = z.infer<typeof StoryCheckSchema>;

const ReviewSchema = z.object({
  walkthrough: z.array(z.string()).default([]),
  storyCheck: StoryCheckSchema.optional(),
  verdict: z.enum(["pass", "fix"]).catch("fix"),
  score: z.number().min(0).max(100).catch(50),
  summary: z.string().nullish().transform((v) => v ?? ""),
  issues: z.array(IssueSchema).default([]),
});

/** Issues that follow mechanically from the reviewer's own evidence: a beat it could not point to, a requirement it marked unmet. */
export function deriveIssues(sc: StoryCheck | undefined, kind: PlanKind): PlanIssue[] {
  if (!sc || kind !== "story") return [];
  const out: PlanIssue[] = [];
  const need: [keyof Pick<StoryCheck, "setup" | "startingEvent" | "choiceOrWish" | "complication" | "twist" | "ending">, string, "block" | "fix"][] = [
    ["startingEvent", "the event that starts the story", "block"],
    ["choiceOrWish", "the choice or wish that drives the story", "block"],
    ["twist", "a twist or payoff that recasts what we saw", "fix"],
    ["ending", "a clear ending", "fix"],
    ["setup", "a setup (who, where, what they want)", "fix"],
    ["complication", "a complication or surprise", "fix"],
  ];
  for (const [k, label, severity] of need) {
    const b = sc[k];
    if (!b || b.shot === null) {
      out.push({ shot: null, area: "story", severity, problem: `No shot of the plan shows ${label}.`, fix: "Rewrite an existing shot (or let two shots share the job) so this is visible on screen." });
    } else if ((k === "startingEvent" || k === "choiceOrWish") && b.shownOnScreen === false) {
      out.push({ shot: b.shot, area: "story", severity: "block", problem: `${label} is only said in words in shot ${b.shot}, never shown on screen.`, fix: `Make the onScreen text of shot ${b.shot} show it happening.` });
    }
  }
  const en = sc.endingNewThing;
  if (en && (en.addsNew === false || /^(nothing|none|n\/a|-)?$/i.test(en.newThing.trim()))) {
    out.push({ shot: sc.ending?.shot ?? null, area: "story", severity: "fix", problem: "The last shot only restates the twist: it shows or says nothing new compared with the shot before it.", fix: "Make the last shot a new final beat: a character's reaction, a joke, a new turn or a visual punchline that was not shown yet." });
  }
  for (const r of sc.ideaRequirements) {
    if (!r.met) out.push({ shot: null, area: "story", severity: "block", problem: `The idea asks for "${r.requirement}" but the plan does not do it${r.evidence ? ` (${r.evidence})` : ""}.`, fix: "Change the shots so this requirement is met." });
  }
  for (const c of sc.placeChanges) {
    if (!c.justifiedByStory) out.push({ shot: c.toShot, area: "continuity", severity: "fix", problem: `The place changes between shot ${c.fromShot} and shot ${c.toShot} although the story does not need it${c.note ? ` (${c.note})` : ""}.`, fix: "Keep every shot in the same place." });
  }
  return out;
}

const opt = <T extends z.ZodType>(t: T) => t.nullish().transform((v) => v ?? undefined);

const PatchSchema = z.object({
  shots: z
    .array(
      z.object({
        index: z.number().int(),
        visual: opt(z.string()),
        narration: opt(z.string()),
        spoken: opt(z.string()),
        roman: opt(z.string()),
        speaker: opt(z.string()),
        continuesPrevious: opt(z.boolean()),
        link: opt(z.enum(["but", "therefore"])),
        anchorKeys: opt(z.array(z.string())),
      })
    )
    .default([]),
  anchors: z
    .array(z.object({ key: z.string(), lockedFeatures: opt(z.string()), kind: opt(z.enum(["character", "subject", "place", "object"])), gender: opt(z.enum(["male", "female", "neutral"])) }))
    .default([]),
  styleBible: opt(z.string()),
  title: opt(z.string()),
  description: opt(z.string()),
  note: z.string().nullish().transform((v) => v ?? ""),
});
export type PlanPatch = z.infer<typeof PatchSchema>;

/** "story": a character story (setup, event, choice, twist, ending); "explainer": a fact video. */
export type PlanKind = "story" | "explainer";

export interface PlanSeo {
  title: string;
  description: string;
  tags: string[];
}

export interface PlanContext {
  kind: PlanKind;
  idea: string;
  language: string;
  format: "short" | "long";
  lengthSeconds: number;
  brief: CreativeBrief;
  hook: { type: string; line: string; visual: string };
  seo: PlanSeo | null;
  script: Script;
}

export interface PlanReviewReport {
  enabled: boolean;
  passed: boolean;
  /** The review could not run (model down, invalid reply): media generation went ahead without it. */
  unavailable?: boolean;
  error?: string;
  rounds: number;
  score: number;
  summary: string;
  /** Issues still open after the last round (block, fix and note). */
  remaining: PlanIssue[];
  history: { round: number; score: number; verdict: string; issues: PlanIssue[] }[];
  /** What the repairs changed, one line each. */
  changes: string[];
  /** Repairs that were proposed but refused by the validation, with the reason. */
  rejected: string[];
  /** The script was written again because of these findings (one entry per new draft). */
  rewrites?: { attempt: number; reasons: string[] }[];
  /** Replaced title/description when the repair changed them. */
  seo?: { title?: string; description?: string };
}

/** Everything the reviewer sees, as plain JSON: nothing is left out and nothing is paraphrased. */
export function buildPackage(ctx: PlanContext) {
  const { brief, script } = ctx;
  const characters = brief.anchors.filter((a) => a.kind === "character").map((a) => a.key);
  return {
    kindOfVideo: ctx.kind === "story" ? "a short animated story" : "a short explainer",
    idea: ctx.idea,
    spokenLanguage: ctx.language,
    format: ctx.format,
    lengthSeconds: ctx.lengthSeconds,
    secondsPerShot: 8,
    brief: {
      promise: brief.promise,
      audience: brief.audience,
      tone: brief.tone,
      styleBible: brief.styleBible,
      subjectMode: brief.subjectMode,
      avoid: brief.avoid,
      visualStyle: brief.visualStyle ?? null,
    },
    hook: ctx.hook,
    titleAndDescription: ctx.seo ? { title: ctx.seo.title, description: ctx.seo.description, tags: ctx.seo.tags } : null,
    anchors: brief.anchors.map((a) => ({
      key: a.key,
      kind: a.kind,
      name: a.name,
      lockedFeatures: a.lockedFeatures,
      gender: a.gender ?? null,
      referenceImagePrompt: anchorImagePrompt(a, brief),
    })),
    allowedSpeakers: ["narrator", ...characters],
    shots: script.shots.map((s) => ({
      index: s.index,
      role: s.role,
      link: s.link,
      continuesPrevious: s.continuesPrevious,
      speaker: s.speaker ?? "narrator",
      saysInSpokenLanguage: s.spoken ?? s.narration,
      captionInRomanLetters: s.roman ?? null,
      meaningInEnglish: s.spoken ? s.narration : null,
      onScreen: s.visual,
      anchorKeys: s.anchorKeys,
      imagePrompt: shotImagePrompt(s, brief),
      videoPrompt: buildVideoPrompt({ shot: s, brief, continuing: s.continuesPrevious }),
    })),
  };
}

export const REVIEW_SYSTEM = [
  "You are the editor-in-chief who approves the PLAN of a short animated video BEFORE any picture, clip or voice is made. Making media costs money and time, so find every problem now.",
  "You receive the complete plan as JSON: the idea, the brief and anchors, the hook, the title and description, and for every shot the spoken line, the caption, the speaker, what is on screen and the EXACT image prompt and video prompt that will be sent to the image and video models. You do not see media: judge the words only.",
  "Check ALL of these, shot by shot and as a whole:",
  "1. STORY: a clear beginning, middle and end; the event that starts the story is SHOWN on screen (not skipped or only told); a real twist or payoff; an ending that lands and does not just restart; every requirement stated in the idea is met (for example 'the characters talk to each other', 'twist ending'); each shot adds ONE new thing and never only restates what was already shown; the hook is honest to the story and starts the story (a statement about a character, never a question to the viewer). ORDER: a warning, rule or promise comes BEFORE the thing it is about. The twist is SHOWN as an action with its cause visible (not a static close-up of the result) and numbers in a line match the picture. The LAST shot is a visual payoff or joke, not a line that explains the moral. No effect (sparkles, smoke) hides the main characters for a whole shot.",
  "2. CONTINUITY: one place and one stretch of time unless the idea needs more; characters, props and the style are described the same way everywhere; continuesPrevious is true only when the shot can start from the last frame of the previous one; nobody appears on screen who is not in anchorKeys and every named character is in anchorKeys.",
  "3. PROMPTS: every imagePrompt and videoPrompt is faithful to its shot's onScreen text; it names the place and the characters; one clear action and ONE camera move that fits in 8 seconds (no scene changes inside a shot); no text, letters, signs or logos requested; no speech or music requested in video prompts (voices are added separately); no contradiction with the styleBible or the anchors; no existing characters, brands or real people; the video prompt describes motion starting from the image prompt's still.",
  "4. DIALOGUE AND LANGUAGE: the speaker of each shot matches who is on screen (or is the narrator); the line fits its shot (the plan says whether each line fits; do not invent a word limit); it sounds like natural everyday spoken language of spokenLanguage, not a stiff translation; verbs agree with the speaker's gender; the Roman-letter caption is the same words as the spoken line in plain Roman letters; no English words leaking into Hindi or Urdu lines unless people really say them; the meaning in English matches the spoken line.",
  "5. SAFETY AND POLICY: nothing violent, sexual, hateful, or dangerous for children; no existing franchise characters; nothing that breaks platform rules.",
  "6. TIMING: the number of shots times secondsPerShot is close to lengthSeconds.",
  "7. PACKAGING: the title and description tell the truth about this story, are not clickbait, and the tags fit.",
  "Severity: 'block' = the video would be wasted or wrong if made as is (missing key event, wrong characters, a prompt that contradicts the script, unsafe content); 'fix' = a clear improvement that must be made; 'note' = optional polish. Verdict 'pass' ONLY when there is no 'block' and no 'fix' issue.",
  "Be specific and short. For each issue give the shot number (null for the whole plan), the area, what is wrong, and exactly how to fix it. Do not invent problems: when something is fine, say nothing about it.",
  "HOW TO WORK (do it in this order, in the JSON you return): (1) 'walkthrough': one line per shot, 'shot N: what is on screen / who says what / what changed in the story'. (2) 'storyCheck': for each story beat give the shot number that carries it, whether it is SHOWN on screen (not only said in a line), and a short piece of evidence from the plan; when no shot carries a beat, put shot null. Also list every requirement of the idea with met true or false and evidence, the place of each shot, and every place that changes between neighbouring shots with whether the story needs it. (3) 'issues' and the verdict, which must agree with your own evidence.",
  "Be a strict editor. Most first drafts have real problems and a perfect plan is rare: score 100 only if every beat, every requirement and every prompt passed your evidence check; a missing beat, an unshown key event, an unmet requirement or a drifting place means a score below 70 and verdict 'fix'.",
  'Reply with ONLY JSON: {"walkthrough": [string], "storyCheck": {"setup": {"shot": number|null, "shownOnScreen": boolean, "evidence": string}, "startingEvent": {same}, "choiceOrWish": {same}, "complication": {same}, "twist": {same}, "ending": {same}, "endingNewThing": {"newThing": "what the LAST shot shows or says that the shot before it did NOT (write nothing if it only repeats or extends the twist)", "addsNew": boolean}, "ideaRequirements": [{"requirement": string, "met": boolean, "evidence": string}], "placeByShot": [string], "placeChanges": [{"fromShot": number, "toShot": number, "justifiedByStory": boolean, "note": string}]}, "verdict": "pass"|"fix", "score": 0-100, "summary": one or two sentences, "issues": [{"shot": number|null, "area": "story"|"continuity"|"prompts"|"dialogue"|"language"|"safety"|"timing"|"packaging", "severity": "block"|"fix"|"note", "problem": string, "fix": string}]}. For an explainer leave the beats out of storyCheck and fill only ideaRequirements.',
].join("\n");

const REPAIR_SYSTEM = [
  "You repair a video plan. You receive the complete plan as JSON and the list of issues a reviewer found. You MUST resolve every 'block' and 'fix' issue: for each one, name the shot(s) that cause it and rewrite them; keep everything else as it is. An answer that only changes speakers or anchorKeys does NOT fix a story problem.",
  "Story-level issues (an idea requirement that is missing, a key event that is not shown, no twist, an ending that restarts the story instead of ending it, a place that drifts) need REWRITTEN shots: give the complete new 'visual' AND the complete new lines for every shot you rewrite (narration, spoken, roman), not a small tweak. An ending shot must be a warm, clear conclusion in the same place with the characters present; never 'a new story begins'. If something must be said or warned about (for example a magic object's warning), put it into the spoken line of the shot where it belongs and show it in that shot's visual.",
  "The image prompt and the video prompt of a shot are built by code from the shot's 'onScreen' text, the style line and the anchors, so to fix a prompt problem you rewrite 'onScreen' (20 to 45 words: ONE clear action, the place, who is where, ONE camera movement, no text or quotation marks), an anchor's lockedFeatures, or the styleBible. Never write prompts yourself.",
  "Rules for the fields you may change per shot: visual (= onScreen), narration (the line in English; when the plan has a spoken language it is the English meaning), spoken (the line in the spoken language, native script, at most 15 words), roman (the same words in plain Roman letters only), speaker (one of allowedSpeakers), continuesPrevious (true or false; shot 1 is always false), link ('but' or 'therefore'; never for shot 1), anchorKeys (keys that exist in anchors). Keep every line short enough for 8 seconds. If you change a spoken line, change its roman caption and its English meaning to match.",
  "An object that has to talk (a talking lantern) must be a speaker: promote it with an anchors entry {key, kind: 'character', gender} and then use its key as the speaker of its lines. You may also change an anchor's lockedFeatures, the styleBible, the title and the description when they are the cause (a description must tell this story in plain words, without source lists). Do not add or remove shots or anchors.",
  "If the message says earlier repair attempts did not fix an issue, make a bigger, more concrete rewrite this time.",
  'Reply with ONLY JSON: {"shots": [{"index": number, ...only the fields you change}], "anchors": [{"key": string, "lockedFeatures"?: string, "kind"?: "character", "gender"?: "male"|"female"|"neutral"}], "styleBible"?: string, "title"?: string, "description"?: string, "note": one short sentence on what you changed}',
].join("\n");

const stripQuotes = (t: string) => t.replace(/["“”]/g, "").replace(/\s+/g, " ").trim();
const wordsIn = (t: string) => t.split(/\s+/).filter(Boolean).length;

/** Applies a repair, refusing every edit that breaks a rule. Returns the new plan and one line per applied or refused edit. */
export function applyPatch(
  ctx: PlanContext,
  patch: PlanPatch,
  fits: (shot: ScriptShot) => boolean
): { ctx: PlanContext; changes: string[]; rejected: string[] } {
  const changes: string[] = [];
  const rejected: string[] = [];
  const brief: CreativeBrief = { ...ctx.brief, anchors: ctx.brief.anchors.map((a) => ({ ...a })) };
  const characters = new Set(brief.anchors.filter((a) => a.kind === "character").map((a) => a.key));
  const speakers = new Set(["narrator", ...characters]);
  const anchorKeys = new Set(brief.anchors.map((a) => a.key));
  const shots: ScriptShot[] = ctx.script.shots.map((s) => ({ ...s, anchorKeys: [...s.anchorKeys] }));
  let seoTitle: string | undefined;
  let seoDescription: string | undefined;

  // Anchors first: an object that must speak can be promoted to a character, which makes it an allowed speaker for the shots below.
  for (const a of patch.anchors) {
    const target = brief.anchors.find((x) => x.key === a.key);
    if (!target) {
      rejected.push(`anchor ${a.key}: no such anchor`);
      continue;
    }
    const did: string[] = [];
    if (a.lockedFeatures !== undefined) {
      const lf = a.lockedFeatures.replace(/\s+/g, " ").trim();
      if (lf.length >= 10 && lf.length <= 500) {
        target.lockedFeatures = lf;
        did.push("lockedFeatures");
      } else rejected.push(`anchor ${a.key}: unusable lockedFeatures`);
    }
    if (a.kind === "character" && target.kind !== "character") {
      target.kind = "character";
      did.push("kind -> character");
    }
    if (a.gender && target.gender !== a.gender) {
      target.gender = a.gender;
      did.push("gender");
    }
    if (did.length) changes.push(`anchor ${a.key}: ${did.join(", ")}`);
  }
  for (const k of brief.anchors.filter((x) => x.kind === "character").map((x) => x.key)) speakers.add(k);

  for (const p of patch.shots) {
    const i = shots.findIndex((s) => s.index === p.index);
    if (i < 0) {
      rejected.push(`shot ${p.index}: there is no such shot`);
      continue;
    }
    const before = shots[i];
    const next: ScriptShot = { ...before, anchorKeys: [...before.anchorKeys] };
    const done: string[] = [];
    if (p.visual !== undefined) {
      const v = stripQuotes(p.visual);
      if (v.length >= 20 && v.length <= 420) {
        next.visual = v;
        done.push("visual");
      } else rejected.push(`shot ${p.index}: new visual has an unusable length (${v.length} characters)`);
    }
    // Lines: accepted together, and only when the result still fits its 8 seconds.
    const lineFields: Partial<ScriptShot> = {};
    if (p.narration !== undefined && p.narration.trim()) lineFields.narration = p.narration.trim();
    if (p.spoken !== undefined && p.spoken.trim()) lineFields.spoken = p.spoken.trim();
    if (p.roman !== undefined) {
      if (/^[\x20-\x7E’‘]+$/.test(p.roman) && p.roman.trim()) lineFields.roman = p.roman.trim();
      else rejected.push(`shot ${p.index}: the Roman caption must be plain Roman letters`);
    }
    if (Object.keys(lineFields).length) {
      const test = { ...next, ...lineFields };
      const spokenLen = wordsIn(test.spoken ?? test.narration);
      if (spokenLen >= 2 && fits(test)) {
        Object.assign(next, lineFields);
        done.push(...Object.keys(lineFields));
      } else rejected.push(`shot ${p.index}: the new line does not fit 8 seconds (${spokenLen} words), kept the old one`);
    }
    if (p.speaker !== undefined) {
      if (speakers.has(p.speaker)) {
        next.speaker = p.speaker;
        done.push("speaker");
      } else rejected.push(`shot ${p.index}: "${p.speaker}" is not an allowed speaker`);
    }
    if (p.continuesPrevious !== undefined) {
      const v = i === 0 ? false : p.continuesPrevious;
      if (v !== next.continuesPrevious) {
        next.continuesPrevious = v;
        done.push("continuesPrevious");
      }
    }
    if (p.link !== undefined && i > 0 && p.link !== next.link) {
      next.link = p.link;
      done.push("link");
    }
    if (p.anchorKeys !== undefined) {
      if (p.anchorKeys.every((k) => anchorKeys.has(k))) {
        next.anchorKeys = p.anchorKeys;
        done.push("anchorKeys");
      } else rejected.push(`shot ${p.index}: anchorKeys contains a key that does not exist`);
    }
    if (done.length) {
      shots[i] = next;
      changes.push(`shot ${p.index}: ${done.join(", ")}`);
    }
  }
  if (patch.styleBible !== undefined) {
    const sb = patch.styleBible.replace(/\s+/g, " ").trim();
    if (sb.length >= 20 && sb.length <= 500) {
      brief.styleBible = sb;
      changes.push("styleBible");
    } else rejected.push("styleBible: unusable length");
  }
  if (patch.title !== undefined && patch.title.trim().length >= 5 && patch.title.trim().length <= 100) {
    seoTitle = patch.title.trim();
    changes.push("title");
  }
  if (patch.description !== undefined && patch.description.trim().length >= 20 && patch.description.trim().length <= 4500) {
    seoDescription = patch.description.trim();
    changes.push("description");
  }
  const seo = ctx.seo ? { ...ctx.seo, ...(seoTitle ? { title: seoTitle } : {}), ...(seoDescription ? { description: seoDescription } : {}) } : null;
  return { ctx: { ...ctx, brief, seo, script: { ...ctx.script, shots } }, changes, rejected };
}

const stripP = (w: string) => w.replace(/[.,!?।؟،"'“”]/g, "");

/** Removes a word that is said twice in a row ("jaadui jaadui"). Compares without punctuation and keeps the first one. */
function dropRepeats(text: string): string {
  const out: string[] = [];
  for (const w of text.trim().split(/\s+/)) {
    if (out.length && stripP(w).length > 1 && stripP(w).toLowerCase() === stripP(out[out.length - 1]).toLowerCase()) continue;
    out.push(w);
  }
  return out.join(" ");
}

/** True when the Roman caption has a word doubled that the spoken line does not double (dropping the repeat makes the word counts equal). */
export function captionRepeatFault(spoken: string | undefined, roman: string | undefined): boolean {
  if (!spoken || !roman) return false;
  const count = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
  const dropped = dropRepeats(roman);
  return dropped !== roman.trim() && count(roman) > count(spoken) && count(dropped) === count(spoken);
}

/**
 * Fixes in code what a program can fix for certain, before and after the model reviews (the model had found "jaadui jaadui"
 * twice on project 16 and the video still went out with it): a word repeated next to itself in the line and in its caption.
 */
export function autoFix(ctx: PlanContext): { ctx: PlanContext; changes: string[] } {
  const changes: string[] = [];
  const shots = ctx.script.shots.map((s) => {
    const next = { ...s };
    // Only a caption that says a word twice while the spoken line says it once is a fault ("JAADUI JAADUI": the voice said it once). A doubled word
    // that is in the spoken line too is correct language (Hindi/Urdu "धीरे धीरे", "dheere dheere") and is never touched; neither is the spoken text itself.
    if (captionRepeatFault(s.spoken, s.roman)) {
      next.roman = dropRepeats(s.roman as string);
      changes.push(`shot ${s.index}: removed a word the caption repeated but the voice says once`);
    }
    return next;
  });
  return changes.length ? { ctx: { ...ctx, script: { ...ctx.script, shots } }, changes } : { ctx, changes };
}

/** Last lines that explain the moral instead of showing it ("the best wishes turn silly moments into friendship"). */
const MORAL = /\b(moral|lesson|teaches us|reminds us|remember that|the best \w+ (is|are|turn|make)|seekh|sabak|سبق|सीख|सबक)\b/i;
/** A hook that talks to the viewer instead of starting the story. */
const VIEWER_HOOK = /^(ever|have you|do you|did you|why do|why does|what if|imagine|want to|kya aap|kabhi)\b/i;

/** Faults a program can find for certain (so the review does not depend on the model noticing them): repeated words, wrong script, bad captions. */
export function deterministicIssues(ctx: PlanContext): PlanIssue[] {
  const out: PlanIssue[] = [];
  const strip = (w: string) => w.replace(/[.,!?।؟،"'“”]/g, "");
  const script = ctx.language === "hi" ? /[ऀ-ॿ]/ : ctx.language === "ur" ? /[؀-ۿ]/ : null;
  for (const s of ctx.script.shots) {
    if (captionRepeatFault(s.spoken, s.roman)) {
      out.push({ shot: s.index, area: "language", severity: "fix", problem: "The caption repeats a word that the spoken line says only once.", fix: "Remove the repeated word from the caption so it matches the voice." });
    }
    if (script && s.spoken) {
      if (!script.test(s.spoken)) out.push({ shot: s.index, area: "language", severity: "fix", problem: "The spoken line is not written in the native script of the language.", fix: "Write the spoken line in the native script." });
      if (!s.roman || !s.roman.trim()) out.push({ shot: s.index, area: "language", severity: "fix", problem: "The shot has no Roman-letter caption.", fix: "Add the Roman-letter caption of the spoken line." });
      else if (/[^\x20-\x7E’‘]/.test(s.roman)) out.push({ shot: s.index, area: "language", severity: "fix", problem: "The Roman caption contains characters that are not plain Roman letters.", fix: "Rewrite the caption in plain Roman letters only." });
      else if (strip(s.roman).split(/\s+/).filter(Boolean).length !== strip(s.spoken).split(/\s+/).filter(Boolean).length) {
        out.push({ shot: s.index, area: "language", severity: "note", problem: "The Roman caption and the spoken line have a different number of words.", fix: "Make the caption transliterate the spoken line word for word." });
      }
    }
    if (!s.visual || s.visual.trim().length < 20) out.push({ shot: s.index, area: "prompts", severity: "block", problem: "The shot has no usable on-screen description, so its image and video prompts are empty.", fix: "Write the on-screen description (one action, the place, one camera move)." });
  }
  if (ctx.kind === "story") {
    const shots = ctx.script.shots;
    const first = shots[0];
    if (first && VIEWER_HOOK.test((first.narration || "").trim())) {
      out.push({ shot: first.index, area: "story", severity: "fix", problem: "The hook is a question to the viewer. A story hook is the story's first dramatic moment, said inside the story.", fix: "Rewrite the first line as a statement about what is happening to a named character, with that character moving on screen." });
    }
    const last = shots[shots.length - 1];
    if (last && MORAL.test(`${last.narration} ${last.spoken ?? ""}`)) {
      out.push({ shot: last.index, area: "story", severity: "fix", problem: "The last line explains the moral instead of showing it.", fix: "End on a visual payoff or a joke; remove the moral summary line." });
    }
  }
  return out;
}

const hasOpenIssues = (issues: PlanIssue[]) => issues.some((i) => i.severity === "block" || i.severity === "fix");

export interface PlanReviewArgs {
  ctx: PlanContext;
  /** The model call (the project's text model, or the one chosen for reviews). */
  ask: Ask;
  /** Asks for JSON and re-asks on invalid replies (nichePipeline.jsonStep). */
  step: JsonStep;
  /** True when a shot's spoken line fits its 8 seconds. */
  fits: (shot: ScriptShot) => boolean;
  /** Repair rounds after the first review (default 2). */
  maxRepairs?: number;
}

/** Reviews, repairs and re-reviews until there is nothing left to fix or the rounds are used up. Never throws: a failure is a report. */
export async function reviewPlan(args: PlanReviewArgs): Promise<{ ctx: PlanContext; report: PlanReviewReport }> {
  const maxRepairs = args.maxRepairs ?? 2;
  let ctx = args.ctx;
  const report: PlanReviewReport = { enabled: true, passed: false, rounds: 0, score: 0, summary: "", remaining: [], history: [], changes: [], rejected: [] };
  try {
    for (let round = 1; round <= maxRepairs + 1; round++) {
      const fixed = autoFix(ctx);
      ctx = fixed.ctx;
      report.changes.push(...fixed.changes.map((c) => `round ${round}: ${c} (in code)`));
      const pkg = buildPackage(ctx);
      const review = await args.step(args.ask, REVIEW_SYSTEM, `Here is the plan to review:\n${JSON.stringify(pkg, null, 1)}`, ReviewSchema);
      // The reviewer's own evidence can contradict its verdict (a beat it could not find): those become issues too and cap the score.
      const derived = deriveIssues(review.storyCheck, ctx.kind);
      const issues = [...review.issues, ...derived, ...deterministicIssues(ctx)];
      const score = derived.length ? Math.min(review.score, 69) : review.score;
      report.rounds = round;
      report.score = score;
      report.summary = review.summary;
      report.remaining = issues;
      report.history.push({ round, score, verdict: derived.length ? "fix" : review.verdict, issues });
      if (!hasOpenIssues(issues)) {
        report.passed = true;
        break;
      }
      if (round > maxRepairs) break;
      const patch = await args.step(
        args.ask,
        REPAIR_SYSTEM,
        `The plan:\n${JSON.stringify(pkg, null, 1)}\n\nIssues to fix:\n${JSON.stringify(issues.filter((i) => i.severity !== "note"), null, 1)}${report.changes.length ? `\n\nEarlier repair attempts already changed: ${report.changes.join("; ")}. These issues remain, so those edits were not enough.` : ""}`,
        PatchSchema
      );
      const applied = applyPatch(ctx, patch, args.fits);
      report.changes.push(...applied.changes.map((c) => `round ${round}: ${c}`));
      report.rejected.push(...applied.rejected.map((c) => `round ${round}: ${c}`));
      if (!applied.changes.length) break;
      ctx = applied.ctx;
    }
    const last = autoFix(ctx);
    ctx = last.ctx;
    report.changes.push(...last.changes.map((c) => `final: ${c} (in code)`));
    if (ctx.seo && args.ctx.seo && (ctx.seo.title !== args.ctx.seo.title || ctx.seo.description !== args.ctx.seo.description)) {
      report.seo = { title: ctx.seo.title, description: ctx.seo.description };
    }
  } catch (e) {
    report.unavailable = true;
    report.error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    return { ctx, report }; // repairs made in earlier rounds are kept
  }
  return { ctx, report };
}
