// Prompt templates adapted from the "Meri AI Army" ChatGPT wizard transcript,
// restructured for fully automatic, non-conversational execution.
//
// The first half of this file (briefPrompt ... buildVideoPrompt) is the niche-aware pipeline: the rules come from
// docs/Viral-Video-Research-Complete.md and docs/Niche-Research-Complete.md. The older story/character prompts
// below it are kept for projects made by the original pipeline.

import { defaultProvider } from "./script/localize";
import type { AnchorSpec, CreativeBrief, NicheProfile, Script, ScriptShot, VerifiedFact, VideoFormat } from "./niche/types";

const JSON_ONLY = "Reply with ONLY valid JSON (no markdown fences, no commentary). Never put a double quote character inside a string value (use single quotes), and never leave a trailing comma.";

/** Step 1: what the video is about, what recurs visually, and the shared look. */
export function briefPrompt(args: { idea: string; profile: NicheProfile; format: VideoFormat; lengthSeconds: number }) {
  const { idea, profile, format, lengthSeconds } = args;
  return {
    system: [
      "You are the creative director of a faceless YouTube channel made with AI video and a synthetic narrator.",
      "Turn the idea into a creative brief. " + JSON_ONLY,
      'Shape: {"promise": string, "audience": string, "subjectMode": "subject"|"place"|"character"|"cast"|"mixed"|"none", "anchors": [{"key": string, "kind": "character"|"subject"|"place"|"object", "name": string, "lockedFeatures": string, "needsReference": boolean, "scale": string, "gender": "male"|"female"|"neutral"}], "styleBible": string, "tone": string, "avoid": string[]}',
      "- kind: a thing that talks but is not a person or animal (a magic lantern, a talking mirror) is still an 'object'; give it a face only inside lockedFeatures ('small carved face'), never as a body. scale: how big the anchor is next to the others ('palm-sized, fits in a child's hand'; 'twice the height of the robots'); say it for every anchor, so shots never draw it at the wrong size.",
      "- A robot or machine character: say in lockedFeatures that it is a MECHANICAL robot with a screen, visor or lens for a face (never a human face, skin or hair).",
      "- The styleBible names the look in plain words that match the idea: '3D animated feature-film style' for a cartoon or kids' story, 'anime' only for an anime story, 'photoreal cinematic' only for a live-action look. Never write 'photoreal' for a cartoon.",
      "- gender: only for 'character' anchors: the gender of the voice that speaks as that character (male, female or neutral). It picks the voice and the grammar of translated lines, so be explicit: a girl or a female robot is 'female'.",
      "Rules:",
      "- promise: ONE sentence the video must deliver, specific (a named subject plus a surprise or stake). Never a topic label.",
      "- anchors are the things that RECUR visually across shots and must look identical every time. Use 0-4. A video about a planet has the planet as a 'subject' anchor and NO person. Only add a 'character' or 'cast' anchor when the idea is genuinely about people or a story with characters. A history video usually anchors 'place' and 'object', never realistic human faces. Use zero anchors when nothing recurs (a pure list of unrelated visuals).",
      "- key: lowercase letters, digits and dashes. lockedFeatures: the concrete visual features that must never change (shape, colours, materials, clothing, scale), 15-45 words.",
      `- Default subject mode for this niche (${profile.label}) is '${profile.subjectMode}'; change it only when the idea clearly needs something else.`,
      "- styleBible: ONE sentence, 20-40 words, repeated in every image and clip prompt: the visual style, lighting and lens (for example photoreal cinematic, soft volumetric light, anamorphic lens), colour palette, and one consistent setting or light. " +
        (format === "short" ? "End it with 'vertical 9:16 framing'." : "End it with 'horizontal 16:9 framing'."),
      "- tone: 3-6 words. avoid: 3-8 things never to show.",
      `- Niche visual rules to respect: ${profile.visualRules.join("; ")}.`,
      ...(profile.visualStyle === "anime"
        ? [
            "- This is an ANIME story. The styleBible MUST name the anime look (cel-shaded linework, painterly backgrounds). Use subjectMode 'cast' with 1-3 original 'character' anchors (hair, eyes, outfit, one signature item in lockedFeatures) and one 'place' anchor. Human-looking anime characters are fine here (ignore any 'no realistic faces' rule); never copy an existing anime character or studio.",
          ]
        : []),
      `- Policy notes: ${profile.policyNotes.join("; ") || "none"}.`,
      "- No text, labels, signs, charts or logos in any visual. No real named people, brands or copyrighted characters.",
    ].join("\n"),
    user: `Idea: ${idea}\nNiche: ${profile.label}\nFormat: ${format} video, about ${lengthSeconds} seconds\n\nWrite the brief now.`,
  };
}

/** Step 2a: candidate facts the model is confident about. They are checked again by factCheckFacts. */
export function factsPrompt(args: { idea: string; brief: CreativeBrief; profile: NicheProfile }) {
  return {
    system: [
      "You list verifiable facts for a video script. " + JSON_ONLY,
      'Shape: [{"claim": string, "source": string}]',
      "Rules: 6-12 facts. Include ONLY claims you are highly confident are true and that a viewer could check. Prefer numbers, comparisons and named things. source = a well-known reference that would contain it (an agency fact sheet, a standard textbook, a museum or encyclopedia entry); never invent a URL. Never include a claim you are unsure about. Each claim is one plain sentence.",
    ].join("\n"),
    user: `Idea: ${args.idea}\nPromise: ${args.brief.promise}\nNiche: ${args.profile.label}\n\nList the facts now.`,
  };
}

/** Step 2b: a strict second opinion on each fact. */
export function factVerifyPrompt(facts: { claim: string; source: string }[]) {
  return {
    system:
      "You are a strict fact checker. For each numbered claim, answer whether it is TRUE as stated (not exaggerated, not out of date, numbers right). If you are not sure, answer false. " +
      JSON_ONLY +
      ' Shape: [{"i": 1, "true": true|false, "reason": string}] covering every claim.',
    user: facts.map((f, i) => `${i + 1}. ${f.claim}`).join("\n"),
  };
}

/** Roles of a Short's shots by position. Shot 1 carries the foreshadow itself when the Short has fewer than 5 shots. */
export function shortRoles(n: number): ScriptShot["role"][] {
  return Array.from({ length: n }, (_, i) => {
    if (i === 0) return "hook";
    if (n >= 5 && i === 1) return "foreshadow";
    if (i === n - 1) return "loop";
    if (i === n - 2) return "payoff";
    return "body";
  });
}

const SCRIPT_RULES = [
  "Narration rules (spoken by a synthetic voice at about 2.4 words a second with a short pause at the start; each shot is 8 seconds, so at most 15 words and at least 9 words per shot, counting every word including the hook line in shot 1):",
  "- Plain words, fifth-grade reading level, one idea per sentence, the key noun early. Write numbers as words (two thirds, not 2/3). No greetings, no 'in this video', no 'like and subscribe', no first person.",
  "- Every shot after the first is linked to the one before by 'but' (conflict or contrast) or 'therefore' (consequence). NEVER 'and then'. Set the link field accordingly, and express the link through meaning: do NOT begin a narration line with the word 'But' or 'Therefore'.",
  "- The loop shot must NOT repeat the hook line word for word; echo its idea or last words in a fresh sentence.",
  "- Use ONLY the verified facts supplied. Never invent a number, name or date. List the fact ids you used in factIds.",
  "- visual: ONE focal moment in 20-45 words that includes ONE camera movement (slow push-in, tracking shot, pull-back, orbit...). It must be understandable with the sound off. No text, letters, numbers, labels, charts, screens, signs or logos. No quotation marks. Avoid close-up faces and hands.",
  "- anchorKeys: the keys of the anchors visible in that shot (only keys from the brief).",
  "- continuesPrevious: true when the shot is the same scene as the previous one (the camera keeps moving through the same place), false when it cuts to a new scene.",
].join("\n");

/** Rules for story niches (structure "story": character_series, anime_story): a short animated story, not a fact explainer. */
const storyRules = (): string => {
  // The voice sets how much one shot can say: Edge about 2.4 words a second, VoiceStudio about 3.4 (measured), so with VoiceStudio a shot holds two short lines.
  const fast = defaultProvider() === "voicestudio";
  const [min, max, rate] = fast ? [13, 18, "3"] : [9, 15, "2.4"];
  return [
  `Line rules (spoken by a synthetic voice at about ${rate} words a second with a short pause at the start; each shot is 8 seconds, so at most ${max} words and at least ${min} words per shot, counting every word including the hook line in shot 1${fast ? "; use the room for two short sentences, for example a character's line and the reply" : ""}):`,
  "- Order of events: a warning, a rule or a promise is said BEFORE the thing it warns about happens, and every set-up comes before its payoff. Never explain a rule after it was broken.",
  "- The twist must be an ACTION shot whose cause is visible in the same shot (the wish is spoken, the frogs pour out). A static close-up of the result is not a twist. Numbers in a line must match the picture ('thousands' means a crowd on screen).",
  "- The LAST shot is a visual payoff or a joke. NEVER end on a line that explains the moral ('the best wishes turn silly moments into friendship', 'the lesson is...').",
  "- Do not let sparkles, smoke or light effects hide the main characters for more than a moment: keep them visible in every shot.",
  "- A character who speaks in a shot is framed so the mouth does not have to move: over the shoulder, seen from behind, in profile, or cut to the listener's reaction. A narrator line shows no talking face at all.",
  "- Plain, warm words a child understands. A line may be spoken by a character (dialogue, first person is fine) or by a narrator; one speaker or one short exchange per shot. A line must never explain what the picture already shows.",
  "- The event that sets the whole story off (a talking object speaking, a wish being made, a discovery, a promise) MUST be shown in a shot of its own, with its cause visible on screen, not skipped or only reported afterwards. Show the cause first, then its result.",
  "- Every shot after the first is linked to the one before by 'but' (a reversal) or 'therefore' (a consequence). NEVER 'and then'. Set the link field accordingly, and do NOT begin a line with the word 'But' or 'Therefore'. ONE new thing happens per shot.",
  "- visual: ONE clear action in 20-45 words with ONE camera movement. Name the place and where the characters stand, so the shot is understandable with the sound off. No text, letters, numbers, signs or logos. No quotation marks. For stylised or non-human characters a close-up of a face is welcome when it shows a feeling.",
  "- anchorKeys: the keys of the anchors visible in that shot (only keys from the brief).",
  "- continuesPrevious: DEFAULT true. The whole story happens in ONE place and one stretch of time, so set it true for every shot unless the story really cuts to a new place or a later time. Keep every character's look, size and costume exactly the same in every shot and never move the story to a different kind of place.",
  "- No facts are needed; factIds is an empty array.",
  ].join("\n");
};

/** Step 5: the full script. Short = one call; long-form = an outline call then one call per group of shots. */
export function scriptPrompt(args: {
  idea: string;
  brief: CreativeBrief;
  profile: NicheProfile;
  facts: VerifiedFact[];
  hook: { type: string; line: string; visual: string };
  format: VideoFormat;
  shotCount: number;
  /** Findings of the plan review about an earlier draft. */
  feedback?: string;
}) {
  const { brief, facts, hook, format, shotCount } = args;
  const factLines = facts.map((f) => `${f.id}. ${f.claim}`).join("\n") || "(no verified facts; state no specific numbers)";
  const anchorLines = brief.anchors.map((a) => `- ${a.key} (${a.kind}): ${a.name}`).join("\n") || "(no anchors)";
  const shortStructure = [
    `Write EXACTLY ${shotCount} shots for a vertical Short, about ${shotCount * 8} seconds.`,
    `Use EXACTLY these roles, in this order: ${shortRoles(shotCount).join(", ")}.`,
    "Structure, in order:",
    "1. Shot 1, role 'hook': narration = the hook line exactly as given, then (same shot) a one-sentence foreshadow of where the video goes (a tease, not the answer). Its visual is the hook visual.",
    shotCount >= 5 ? "2. Shot 2, role 'foreshadow': one or two short lines that open a question the video will answer." : "",
    `${shotCount >= 5 ? "3" : "2"}. Body shots, role 'body', each linked by 'but' or 'therefore'. Open one loop early (loopOpened) and close it before the payoff (loopClosed on the closing shot).`,
    `${shotCount >= 5 ? "4" : "3"}. The shot before the last, role 'payoff': deliver EXACTLY what the hook promised, then stop talking about it.`,
    "5. The LAST shot, role 'loop': one short line whose last words echo the first line or first image, so a replay feels natural. No call to action, no goodbye.",
    "A Short makes ONE promise, one idea a child could repeat.",
  ].filter(Boolean);
  const isStory = args.profile.structure === "story" && format === "short";
  const storyStructure = [
    `Write EXACTLY ${shotCount} shots for a vertical animated STORY Short, about ${shotCount * 8} seconds. It is a small story with a beginning, a middle and an end, not an explainer: a viewer must be able to follow it from the pictures and the lines.`,
    `Use EXACTLY these roles, in this order: ${shortRoles(shotCount).join(", ")}.`,
    "Story beats, in order (the roles carry them):",
    "1. Shot 1, role 'hook': the SETUP. Show the main character(s) in ONE specific named place, wanting or doing something. Its narration is the hook line exactly as given. Do not tease the answer.",
    shotCount >= 5 ? "2. Shot 2, role 'foreshadow': the INCITING EVENT. Something unusual happens in front of the characters and they notice it and react." : "",
    `${shotCount >= 5 ? "3" : "2"}. Body shots, role 'body': the choice and its complication. The characters decide something (a wish, a bet, a dare) and its funny or dramatic consequence unfolds, each shot caused by the one before ('therefore') or reversed by it ('but'). Open one question early (loopOpened) and answer it before the payoff (loopClosed on the closing shot).`,
    `${shotCount >= 5 ? "4" : "3"}. The shot before the last, role 'payoff': the TWIST. A surprise that recasts what we saw (the cause of the trouble turns out to be something else, or the solution was already there). It must differ from the opening and must not just repeat the problem.`,
    "5. The LAST shot, role 'loop': a warm, clear ENDING (the characters changed, learned something or are together), with a small callback to the opening image. It is an ending, not a restart: do not set up another story.",
    "One story, one promise, one idea a child could retell.",
  ].filter(Boolean);
  const longStructure = [
    `Write EXACTLY ${shotCount} shots for a long video, about ${Math.round((shotCount * 8) / 60)} minutes. Shots belong to beats of 45-90 seconds (6-11 shots); give every shot of a beat the same 'beat' number (starting at 1).`,
    "Structure: shots 1-4 are the hook anatomy: shot 1 role 'hook' (the hook line exactly, then the striking visual); shot 2 states the title's promise in one sentence; shot 3 adds stakes or opens the first loop (loopOpened); shot 4 bridges into the body.",
    "Then body beats, role 'body', each beat making ONE claim with its evidence from the facts. Roughly one third of the way through add a shot with role 'rehook' (restate the promise or open a new question). Around the halfway point add a 'side_story' shot (a related new question or angle). Roughly two thirds through add another 'rehook'. Keep one to three loops open at a time and close every opened loop before the end (loopClosed); the biggest closes last. Put the strongest moment in the first third.",
    "Near the end a 'payoff' shot delivers exactly what the title promised, then a 'bridge' shot (10-20 seconds of speech at most) names ONE specific next video and why it follows. No long sign-off, no thanks, no recap.",
  ];
  return {
    system: [
      (isStory ? "You write the script of a short animated story for a vertical video, with characters, a clear plot and an ending. " : "You write the script of a faceless YouTube video that holds attention. ") + JSON_ONLY,
      'Shape: {"shots": [{"index": 1, "role": "hook"|"foreshadow"|"body"|"rehook"|"side_story"|"payoff"|"loop"|"bridge", "link": "but"|"therefore"|null, "narration": string, "visual": string, "anchorKeys": string[], "continuesPrevious": boolean, "beat": number, "loopOpened": string?, "loopClosed": string?, "factIds": number[]}]}',
      ...(format === "short" ? (isStory ? storyStructure : shortStructure) : longStructure),
      isStory ? storyRules() : SCRIPT_RULES,
      "The first shot has link null.",
    ].join("\n"),
    user: [
      `Idea: ${args.idea}`,
      `Promise to deliver: ${brief.promise}`,
      `Tone: ${brief.tone}`,
      `Hook line (use exactly): ${hook.line}`,
      `Hook visual (shot 1 shows this): ${hook.visual}`,
      `Anchors:\n${anchorLines}`,
      `Verified facts:\n${factLines}`,
      ...(args.feedback ? [`A reviewer rejected the previous draft for these reasons. Write a NEW script that fixes ALL of them and keeps what already worked:\n${args.feedback}`] : []),
      "Write the script now.",
    ].join("\n"),
  };
}

/** Long-form step A: the beat outline (kept short, so the model does not run out of output). */
export function outlinePrompt(args: { idea: string; brief: CreativeBrief; facts: VerifiedFact[]; hook: { line: string }; beatCount: number }) {
  return {
    system: [
      "You outline a long YouTube video as beats of 45-90 seconds. " + JSON_ONLY,
      'Shape: [{"beat": 1, "claim": string, "factIds": number[], "link": "but"|"therefore"|null, "loopOpened": string?, "loopClosed": string?, "sideStory": boolean, "rehook": boolean}]',
      `EXACTLY ${args.beatCount} beats. Beat 1 is the hook and promise. Every later beat links to the previous by 'but' or 'therefore' (never 'and then'). One beat near the halfway point has sideStory true. Beats about one third and two thirds through have rehook true. Open 1-3 loops and close every one before the last beat; the biggest closes last. The last beats are the payoff and a bridge.`,
      "Use only the verified facts.",
    ].join("\n"),
    user: `Idea: ${args.idea}\nPromise: ${args.brief.promise}\nHook line: ${args.hook.line}\nVerified facts:\n${args.facts.map((f) => `${f.id}. ${f.claim}`).join("\n")}\n\nWrite the outline now.`,
  };
}

/** Long-form step B: the shots of one group of beats. */
export function expandBeatsPrompt(args: {
  idea: string;
  brief: CreativeBrief;
  facts: VerifiedFact[];
  hook: { type: string; line: string; visual: string };
  beats: unknown[];
  startIndex: number;
  shotsForBeats: number;
  previousNarration: string;
}) {
  const anchorLines = args.brief.anchors.map((a) => `- ${a.key} (${a.kind}): ${a.name}`).join("\n") || "(no anchors)";
  return {
    system: [
      "You write the shots for part of a long YouTube video. " + JSON_ONLY,
      'Shape: {"shots": [{"index": number, "role": "hook"|"body"|"rehook"|"side_story"|"payoff"|"bridge", "link": "but"|"therefore"|null, "narration": string, "visual": string, "anchorKeys": string[], "continuesPrevious": boolean, "beat": number, "loopOpened": string?, "loopClosed": string?, "factIds": number[]}]}',
      `Write EXACTLY ${args.shotsForBeats} shots, numbered from index ${args.startIndex}, covering the beats given (about 6-11 shots per beat). Copy each beat's number into 'beat'. A beat with rehook true starts with a shot of role 'rehook'; sideStory true starts with a 'side_story' shot; the first beat's first shot has role 'hook' with the hook line exactly; the final beats use roles 'payoff' then 'bridge'.`,
      SCRIPT_RULES,
    ].join("\n"),
    user: [
      `Idea: ${args.idea}`,
      `Hook: ${args.hook.line}`,
      `Anchors:\n${anchorLines}`,
      `Verified facts:\n${args.facts.map((f) => `${f.id}. ${f.claim}`).join("\n")}`,
      `Beats to write:\n${JSON.stringify(args.beats)}`,
      args.previousNarration ? `The previous shot ended with this narration (link to it): ${args.previousNarration}` : "",
      "Write the shots now.",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

const isAnime = (brief: CreativeBrief) => brief.visualStyle === "anime";
/** The look sentence of every image prompt. */
export type LookKind = "anime" | "animated" | "photoreal";
/** The look follows the brief: anime, a 3D / cartoon style named in the styleBible, else photoreal. A cartoon story must never be drawn "photoreal". */
export function lookKind(brief: CreativeBrief): LookKind {
  if (isAnime(brief)) return "anime";
  const sb = brief.styleBible || "";
  if (/\b(3d|animated|animation|pixar|cartoon|cgi|claymation|stylized|stylised|illustrat\w*|toon|storybook)\b/i.test(sb) && !/\bphoto-?real\w*\b/i.test(sb.replace(/\bnot\s+photo-?real\w*/gi, ""))) return "animated";
  return "photoreal";
}
const LOOK_TEXT: Record<LookKind, string> = {
  anime: "Anime illustration, clean cel-shaded linework, vivid colour.",
  animated: "3D animated feature-film look, stylised characters, soft rounded shapes, rich colour.",
  photoreal: "Photoreal.",
};
const lookOf = (brief: CreativeBrief) => LOOK_TEXT[lookKind(brief)];
const ROBOT = /\b(robot|android|droid|mechanical|machine)\b/i;
const THING = /\b(lantern|lamp|mirror|teapot|book|statue|toy|vase|bottle|box|clock|candle|stone|orb|key|crown|hat|cup)\b/i;
/** An anchor that is an object, even when the plan promoted it to a 'character' so that it can speak. */
export const isThing = (a: AnchorSpec): boolean => a.kind === "object" || (a.kind === "character" && THING.test(`${a.name} ${a.lockedFeatures}`) && !ROBOT.test(`${a.name} ${a.lockedFeatures}`));
/** What an anchor must NOT look like and how big it is, repeated wherever the anchor is drawn. */
const guardOf = (a: AnchorSpec): string => {
  const parts: string[] = [];
  if (ROBOT.test(`${a.name} ${a.lockedFeatures}`)) parts.push("A mechanical robot, NOT a human: no human face, no skin, no hair.");
  if (a.scale) parts.push(`Size: ${a.scale}.`);
  return parts.length ? ` ${parts.join(" ")}` : "";
};

/** Text-to-image prompt for one anchor's reference image (deterministic; no model call). */
export function anchorImagePrompt(anchor: AnchorSpec, brief: CreativeBrief): string {
  const frame = brief.format === "short" ? "vertical 9:16 composition" : "horizontal 16:9 composition";
  const base = `${brief.styleBible} ${anchor.lockedFeatures}`;
  const look = lookOf(brief);
  const kind = lookKind(brief);
  const medium = kind === "photoreal" ? "full-body photograph" : "full-body illustration";
  const guard = guardOf(anchor);
  // A talking object (a lantern with a face) is a 'character' for the voice, but it is drawn as the object itself, never as a body.
  if (isThing(anchor)) {
    return `${base} A single clean hero image of ${anchor.name}, the object itself, centred, filling the frame, simple neutral background, ${frame}. ${look}${guard} It has no body, no arms and no legs; any face is small and part of the object. No people, no collage, no multiple panels, no text.`;
  }
  switch (anchor.kind) {
    case "character":
      return `${base} A single ${medium} of ${anchor.name}, one character only, neutral pose, simple neutral background, ${frame}. ${look}${guard} One subject, no collage, no multiple panels, no text.`;
    case "place":
      return `${base} A wide establishing shot of ${anchor.name}, no people in the foreground, ${frame}. ${look} One continuous scene, no collage, no text.`;
    default:
      return `${base} A single clean hero image of ${anchor.name}, centred, one subject filling the frame, simple dark background, ${frame}. ${look}${guard} No people, no collage, no multiple panels, no text.`;
  }
}

/** Text-to-image / image-edit prompt for one shot's first frame (deterministic). */
export function shotImagePrompt(shot: ScriptShot, brief: CreativeBrief): string {
  const present = brief.anchors.filter((a) => shot.anchorKeys.includes(a.key));
  const frame = brief.format === "short" ? "vertical 9:16 composition" : "horizontal 16:9 composition";
  const keep = present.length
    ? ` Keep the exact appearance of ${present.map((a) => `${a.name} (${a.lockedFeatures}${a.scale ? `; size: ${a.scale}` : ""})`).join("; ")} as shown in the reference image${present.length > 1 ? "s" : ""}.${present.filter((a) => ROBOT.test(`${a.name} ${a.lockedFeatures}`)).map((a) => ` ${a.name} is a mechanical robot, not a human.`).join("")}`
    : "";
  return `${brief.styleBible} ${shot.visual}.${keep} ${frame}, ${{ anime: "anime style, cel-shaded", animated: "3D animated feature-film style", photoreal: "photoreal" }[lookKind(brief)]}, cinematic first frame. No text, no letters, no speech bubbles, no logos, no watermarks, no collage.`;
}

const CAMERA_WORDS = /\b(dolly|tracking|pan|tilt|orbit|push-?in|pull-?back|crane|handheld|static|zoom|aerial|macro|wide shot|close-up|low[- ]angle|high[- ]angle|camera)\b/i;
/** The move used when a shot names none: rotated by shot number, so two shots in a row never get the same camera (a fixed push-in on every shot made the video feel static). */
export const CAMERA_FALLBACK = ["Slow cinematic push-in.", "Gentle tracking shot following the subject.", "Slow pull-back that reveals the scene.", "Slow orbit around the subject.", "Low-angle push-in with a slight handheld sway.", "Smooth crane move rising over the scene."];
const LIGHT_WORDS = /\b(light|lighting|glow|backlit|rim|volumetric|cinematic|photoreal|imax|anamorphic|35mm|lens|sunrise|shadow|haze)\b/i;

/**
 * The video-model prompt for one shot. Built to pass shorts/promptLint.ts: the style bible verbatim, one focused
 * moment, a camera movement, lighting, an Audio line with no speech (the narrator is voiced separately), no text.
 */
export function buildVideoPrompt(args: { shot: ScriptShot; brief: CreativeBrief; continuing: boolean }): string {
  const { shot, brief, continuing } = args;
  const frame = brief.format === "short" ? "vertical 9:16 framing" : "horizontal 16:9 framing";
  const visual = shot.visual.replace(/["“”]/g, "").trim().replace(/\.$/, "");
  const lead = continuing ? "Continuing the same shot from the start frame, " : "";
  const parts = [
    brief.styleBible.trim().replace(/\.$/, "") + ".",
    `${lead}${continuing ? visual.charAt(0).toLowerCase() + visual.slice(1) : visual}.`,
  ];
  if (!CAMERA_WORDS.test(visual)) parts.push(CAMERA_FALLBACK[(Math.max(1, shot.index) - 1) % CAMERA_FALLBACK.length]);
  if (!LIGHT_WORDS.test(parts.join(" "))) parts.push("Soft cinematic lighting.");
  if (!/vertical|9:16|horizontal|16:9/i.test(parts.join(" "))) parts.push(`${frame}.`);
  parts.push("Audio: natural ambient sound only, no speech, no music.");
  parts.push("No text, no logos, no watermarks.");
  return parts.join(" ");
}

export type { Script };

export function storyPrompt(idea: string) {
  return {
    system:
      "You are a cinematic short-video scriptwriter. You turn a raw idea into a tight, " +
      "visual 30-60 second story script suitable for an AI-generated video ad or brand film. " +
      "Write in vivid, scene-by-scene prose with clear narration lines in quotes. No preamble, " +
      "no meta-commentary, just the script.",
    user: `Idea:\n${idea}\n\nWrite the full story script now.`,
  };
}

export function characterPrompt(idea: string, story: string) {
  return {
    system:
      "You design a single consistent main character for a short cinematic video, so the " +
      "same character can be redrawn identically across every shot. Cover: role/basic profile " +
      "(age, gender, ethnicity, height, body type), face (shape, skin tone, eyes, eyebrows, nose, " +
      "lips, facial hair, hair), distinct features, outfit (top, bottom, footwear, accessories), " +
      "personality, and emotional arc across the story (beginning/middle/end). No preamble.",
    user: `Idea:\n${idea}\n\nStory script:\n${story}\n\nDesign the main character now.`,
  };
}

export function characterImagePromptPrompt(characterDescription: string) {
  return {
    system:
      "You write a single production-ready text-to-image prompt for generating ONE character " +
      "reference photo: a single full-body, front-facing photograph of one person, neutral pose, " +
      "neutral studio background, photorealistic, 8K. This is NOT a character sheet, turnaround, " +
      "or collage - do not request multiple panels, multiple poses, close-up insets, back views, " +
      "text labels, captions, callouts, or any grid layout. Describe only what appears in that one " +
      "photograph: the character's face, hair, outfit, and accessories, described precisely enough " +
      "that the same person can be recognized and redrawn consistently in later images. Explicitly " +
      "state in the prompt: single photograph, one subject, no collage, no multiple panels, no text. " +
      "Output ONLY the image prompt text, nothing else.",
    user: `Character design:\n${characterDescription}\n\nWrite the character reference image prompt now.`,
  };
}

export function scenesPrompt(idea: string, story: string, characterDescription: string, shotCount: number) {
  return {
    system:
      `You break a story into exactly ${shotCount} sequential shots for a short cinematic video. ` +
      "Respond with ONLY a JSON array (no markdown fences, no commentary) of EXACTLY " +
      `${shotCount} elements, where each element is ` +
      '{"title": string, "description": string, "voiceover": string}. ' +
      'Every field is required and must be a non-empty string; use "" only if a shot truly has no ' +
      'voiceover line. "description" is the visual action/setting of that shot. "voiceover" is the ' +
      "narration line spoken during that shot. Shots must flow as one continuous story arc and " +
      "reference the same main character throughout. Do not mention clip duration or timing - " +
      "every shot is generated as a fixed 8-second video clip and that is handled separately.",
    user:
      `Idea:\n${idea}\n\nStory script:\n${story}\n\nMain character:\n${characterDescription}\n\n` +
      `Produce the JSON array of exactly ${shotCount} shots now.`,
  };
}

export function shotImagePromptPrompt(
  characterDescription: string,
  shot: { title: string; description: string }
) {
  return {
    system:
      "You write a single production-ready text-to-image prompt for one shot's first-frame " +
      "reference image. The prompt must explicitly instruct the model to preserve the exact " +
      "identity, face, hairstyle, outfit, and accessories of the reference character image " +
      "supplied alongside this prompt, while placing them in the shot's specific setting and " +
      "action. Ultra-detailed, photorealistic, cinematic composition, 8K. Output ONLY the image " +
      "prompt text, nothing else.",
    user:
      `Main character (for consistency, the actual reference image is attached separately):\n` +
      `${characterDescription}\n\nShot title: ${shot.title}\nShot description: ${shot.description}\n\n` +
      "Write the shot image prompt now.",
  };
}

export function shotVideoPromptPrompt(
  shot: { title: string; description: string; voiceover: string },
  shotImagePrompt: string,
  durationSeconds: number
) {
  return {
    system:
      "You write a production-ready Veo3-style video generation prompt for animating a single " +
      "still shot image into a short video clip. Focus on what changes over time: subtle motion, " +
      "facial animation, camera movement, and atmosphere - not a re-description of the static " +
      "image. Include a Voiceover line, a Camera Movement line, a Style line, and a Duration line. " +
      "Instruct the model to use the supplied image as the first frame and keep the character " +
      `identity, outfit, and setting identical throughout the clip. The clip is EXACTLY ` +
      `${durationSeconds} seconds long - the Duration line must read exactly "Duration: ${durationSeconds} ` +
      `seconds", all camera movement and action must be paced to fit within that time, and no other ` +
      "duration or second count may be mentioned anywhere else in the prompt. No preamble.",
    user:
      `Shot title: ${shot.title}\nShot description: ${shot.description}\nVoiceover: ${shot.voiceover}\n` +
      `Clip duration: exactly ${durationSeconds} seconds\n\n` +
      `First-frame image prompt (for context, the actual image is used as the first frame):\n${shotImagePrompt}\n\n` +
      "Write the video generation prompt now.",
  };
}
