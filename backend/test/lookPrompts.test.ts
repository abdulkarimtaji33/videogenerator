import { describe, expect, it } from "vitest";
import { anchorImagePrompt, lookKind, shotImagePrompt } from "../src/prompts";
import type { CreativeBrief, ScriptShot } from "../src/niche/types";

const brief = (styleBible: string, extra: Partial<CreativeBrief> = {}): CreativeBrief => ({
  niche: "character_series",
  format: "short",
  lengthSeconds: 24,
  promise: "Two robots find a talking lantern.",
  audience: "kids",
  subjectMode: "cast",
  anchors: [
    { key: "bholu", kind: "character", name: "Bholu", lockedFeatures: "orange boxy robot body with a round yellow screen face", needsReference: true, gender: "male" },
    { key: "lantern", kind: "object", name: "Lantern", lockedFeatures: "small brass oil lantern with a carved face", needsReference: true, scale: "palm-sized, fits in a child's hand" },
  ],
  styleBible,
  tone: "warm",
  avoid: [],
  ...extra,
});
const shot = { index: 1, role: "hook", link: null, narration: "x", visual: "Bholu lifts the lantern in the market.", anchorKeys: ["bholu", "lantern"], continuesPrevious: false } as ScriptShot;

describe("the look follows the brief", () => {
  it("a 3D animated story is never drawn photoreal", () => {
    const b = brief("3D animated feature film style, warm volumetric night lighting, vertical 9:16 framing.");
    expect(lookKind(b)).toBe("animated");
    expect(shotImagePrompt(shot, b)).not.toMatch(/photoreal/i);
    expect(anchorImagePrompt(b.anchors[0], b)).not.toMatch(/photograph/i);
  });
  it("a live-action brief stays photoreal and anime stays anime", () => {
    expect(lookKind(brief("Photoreal cinematic, anamorphic lens, vertical 9:16 framing."))).toBe("photoreal");
    expect(lookKind(brief("Anime look, cel-shaded linework, vertical 9:16 framing.", { visualStyle: "anime" }))).toBe("anime");
  });
});

describe("anchor guards", () => {
  const b = brief("3D animated feature film style, soft light, vertical 9:16 framing.");
  it("a robot is a mechanical robot, not a human", () => {
    expect(anchorImagePrompt(b.anchors[0], b)).toMatch(/NOT a human/);
    expect(shotImagePrompt(shot, b)).toMatch(/Bholu is a mechanical robot, not a human/);
  });
  it("an object keeps its size in the reference and in every shot", () => {
    expect(anchorImagePrompt(b.anchors[1], b)).toMatch(/palm-sized/);
    expect(shotImagePrompt(shot, b)).toMatch(/size: palm-sized/);
  });
});

describe("a talking object", () => {
  it("promoted to a character so it can speak, it is still drawn as the object, not as a body", () => {
    const b = brief("3D animated feature film style, soft light, vertical 9:16 framing.");
    const lantern = { ...b.anchors[1], kind: "character" as const, gender: "female" as const };
    const p = anchorImagePrompt(lantern, b);
    expect(p).toMatch(/the object itself/);
    expect(p).toMatch(/no body, no arms and no legs/);
    expect(p).not.toMatch(/full-body/);
  });
});

import { judge, checkAnchorImage } from "../src/images/anchorCheck";
import fs from "fs";
import os from "os";
import path from "path";

describe("anchor check (the vision verdict is a canned reply here only because a real model cannot be made to give a wrong picture on demand)", () => {
  const b = brief("3D animated feature film style, soft light, vertical 9:16 framing.");
  it("a robot with a human face fails even when the model says it matches", () => {
    const v = judge({ matches: true, problems: [], looksHuman: true, style: "3d-animated" }, b.anchors[0], "animated");
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/human face/);
  });
  it("a photograph fails an animated brief", () => {
    expect(judge({ matches: true, problems: [], looksHuman: false, style: "photo" }, b.anchors[1], "animated").ok).toBe(false);
  });
  it("a good picture passes and the image is sent to the model", async () => {
    const f = path.join(os.tmpdir(), `anchor-${Date.now()}.png`);
    fs.writeFileSync(f, Buffer.from("89504e470d0a1a0a", "hex"));
    let sent = 0;
    const v = await checkAnchorImage({ file: f, anchor: b.anchors[1], brief: b, wantStyle: "animated", ask: async (_s, _u, images) => ((sent = images.length), '{"matches":true,"looksHuman":false,"style":"3d-animated","problems":[]}') });
    fs.rmSync(f);
    expect(v.ok).toBe(true);
    expect(sent).toBe(1);
  });
});

import { buildVideoPrompt, CAMERA_FALLBACK } from "../src/prompts";
describe("camera fallback", () => {
  const b = brief("3D animated feature film style, soft light, vertical 9:16 framing.");
  it("a shot with no camera words gets a move, and neighbouring shots get different ones", () => {
    const mk = (i: number) => buildVideoPrompt({ shot: { ...shot, index: i, visual: "Bholu holds the lantern in the quiet market" }, brief: b, continuing: false });
    expect(mk(1)).toContain(CAMERA_FALLBACK[0]);
    expect(mk(2)).toContain(CAMERA_FALLBACK[1]);
    expect(mk(1)).not.toContain(CAMERA_FALLBACK[1]);
  });
  it("a shot that names its own camera keeps it", () => {
    const p = buildVideoPrompt({ shot: { ...shot, index: 3, visual: "An orbit around Bholu as he laughs" }, brief: b, continuing: false });
    expect(p).not.toContain(CAMERA_FALLBACK[2]);
  });
});

import { seoPrompt, languageRules } from "../src/seo/seo";
describe("SEO for a Hindi video", () => {
  const b = brief("3D animated feature film style, soft light, vertical 9:16 framing.");
  it("asks for Hindi and Hinglish packaging, and forbids unearned hype words", () => {
    const p = seoPrompt({ idea: "x", brief: b, hookLine: "h", facts: [], language: "hi" });
    expect(p.system).toMatch(/Devanagari/);
    expect(p.system).toMatch(/Hinglish/);
    expect(p.system).toMatch(/shocking/);
  });
  it("adds nothing for English", () => {
    expect(languageRules("en")).toBe("");
    expect(seoPrompt({ idea: "x", brief: b, hookLine: "h", facts: [] }).system).not.toMatch(/Hinglish/);
  });
});
