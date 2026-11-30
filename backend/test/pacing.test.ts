import { describe, expect, it } from "vitest";
import { clipSecondsFor, trimClipsToSpeech, speechCoverage, MIN_CLIP_SECONDS } from "../src/shorts/pacing";
import { maxSpokenWords } from "../src/script/localize";

const plan = (clips: { id: string; seconds: number; narration: string }[]) => ({ clips, narration: { delay: 0.25 }, targetSeconds: 15 }) as any;

describe("pacing", () => {
  it("cuts a clip to speech + delay + tail", () => {
    expect(clipSecondsFor(3.5, 0.25, 8)).toBe(4.4);
  });
  it("never longer than the clip, never shorter than the minimum", () => {
    expect(clipSecondsFor(9, 0.25, 8)).toBe(8);
    expect(clipSecondsFor(0.5, 0.25, 8)).toBe(MIN_CLIP_SECONDS);
  });
  it("trims every spoken clip in place and leaves silent shots alone", () => {
    const p = plan([
      { id: "a", seconds: 8, narration: "x" },
      { id: "b", seconds: 8, narration: "" },
    ]);
    const r = trimClipsToSpeech(p, [{ clipId: "a", seconds: 3, room: 7, fits: true }]);
    expect(p.clips[0].seconds).toBe(3.9);
    expect(p.clips[1].seconds).toBe(8);
    expect(r).toEqual({ before: 16, after: 11.9 });
  });
  it("coverage rises after trimming", () => {
    const ids = ["a", "b", "c", "d"];
    const p = plan(ids.map((id) => ({ id, seconds: 8, narration: "x" })));
    const spoken = ids.map((id) => ({ clipId: id, seconds: 3.6, room: 7, fits: true }));
    const before = speechCoverage(p, spoken);
    trimClipsToSpeech(p, spoken);
    expect(speechCoverage(p, spoken)).toBeGreaterThan(before);
    expect(speechCoverage(p, spoken)).toBeGreaterThan(0.7);
  });
  it("the LAST shot plays on after its line so the closing action can finish (project 19 lost its frog finale)", () => {
    const p = plan([{ id: "a", seconds: 8, narration: "x" }, { id: "b", seconds: 8, narration: "y" }]);
    trimClipsToSpeech(p, [{ clipId: "a", seconds: 3.6, room: 7, fits: true }, { clipId: "b", seconds: 3.6, room: 7, fits: true }]);
    expect(p.clips[0].seconds).toBe(4.5);
    expect(p.clips[1].seconds).toBe(6.4);
  });
  it("VoiceStudio carries clearly more words per shot than Edge", () => {
    expect(maxSpokenWords("hi", "voicestudio")).toBeGreaterThan(maxSpokenWords("hi", "edge") + 5);
    expect(maxSpokenWords("hi", "voicestudio")).toBeLessThan(maxSpokenWords("ur", "voicestudio"));
  });
});

import { editQaChecks, MIN_SPEECH_SHARE } from "../src/shorts/qa";
describe("speech_coverage QA check", () => {
  it("fails a mostly-quiet video (project 16: 21 s of speech in 47 s) and passes a trimmed one", () => {
    const quiet = editQaChecks({ duration: 47.4, speechSeconds: 21.2 }).find((c) => c.id === "speech_coverage");
    expect(quiet?.ok).toBe(false);
    const tight = editQaChecks({ duration: 30, speechSeconds: 21.2 }).find((c) => c.id === "speech_coverage");
    expect(tight?.ok).toBe(true);
    expect(MIN_SPEECH_SHARE).toBeGreaterThan(0.45);
  });
  it("is not checked when no speech length is given", () => {
    expect(editQaChecks({ duration: 30 }).some((c) => c.id === "speech_coverage")).toBe(false);
  });
});
