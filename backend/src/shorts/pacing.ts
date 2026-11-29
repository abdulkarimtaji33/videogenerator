// Pacing: a clip is kept only as long as its speech needs. Every Flow clip is 8 s, but a line of 3-4 s of speech left half of each
// shot as a quiet drone (project 16: speech covered 45% of the runtime). After narration each clip is cut to
// speech + lead-in + a short tail; a shot without speech keeps a short minimum.

import type { NarrationResult } from "./narrate";
import type { ShortPlan } from "./plan";

export const TAIL_SECONDS = 0.6;
export const MIN_CLIP_SECONDS = 2.5;

/** Seconds a clip should run given how long its speech is. Never longer than the clip itself, never shorter than the minimum. */
export function clipSecondsFor(speechSeconds: number, delay: number, clipSeconds: number): number {
  const want = Math.round((speechSeconds + delay + TAIL_SECONDS) * 10) / 10;
  return Math.min(clipSeconds, Math.max(MIN_CLIP_SECONDS, want));
}

/** Shortens each clip of the plan to its speech (in place) and returns the old and new total length. */
export function trimClipsToSpeech(plan: ShortPlan, spoken: NarrationResult[]): { before: number; after: number } {
  const before = plan.clips.reduce((n, c) => n + c.seconds, 0);
  const byId = new Map(spoken.map((r) => [r.clipId, r]));
  for (const c of plan.clips) {
    const r = byId.get(c.id);
    if (!r || !c.narration.trim()) continue;
    c.seconds = clipSecondsFor(r.seconds, plan.narration.delay, c.seconds);
  }
  const after = plan.clips.reduce((n, c) => n + c.seconds, 0);
  plan.targetSeconds = Math.max(15, after);
  return { before, after };
}

/** Share of the runtime that has speech in it (0..1). */
export function speechCoverage(plan: ShortPlan, spoken: NarrationResult[]): number {
  const total = plan.clips.reduce((n, c) => n + c.seconds, 0);
  const said = spoken.reduce((n, r) => n + Math.min(r.seconds, plan.clips.find((c) => c.id === r.clipId)?.seconds ?? r.seconds), 0);
  return total > 0 ? said / total : 0;
}
