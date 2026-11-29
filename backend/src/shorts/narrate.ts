// Narration step: one speech file per clip (consistent voice, exact timing per clip), then word timestamps
// from Whisper aligned to the exact script words so captions use the right spelling and land on time.
import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { TTS_PROVIDERS, defaultTtsProvider } from "../providers";
import { runPaths } from "./assemble";
import { probe } from "./ffmpeg";
import type { ShortPlan } from "./plan";
import type { TtsProvider } from "../providers/types";
import { Word, alignScript, transcribeWords } from "./tts";

export interface NarrationResult {
  clipId: string;
  seconds: number;
  room: number;
  fits: boolean;
  skipped?: boolean;
}

export interface NarrateOptions {
  force?: boolean;
  ttsProvider?: string;
  /** Inject a speech provider (tests). */
  provider?: TtsProvider;
  /** Inject word timing (tests); defaults to OpenAI Whisper. */
  transcribe?: (file: string) => Promise<Word[]>;
}

/** What decides a line's speech: when it changes the line is spoken again, otherwise the files are reused. */
export const narrationHash = (plan: ShortPlan, c: ShortPlan["clips"][number]): string =>
  createHash("sha1").update(JSON.stringify([plan.narration.voice, plan.narration.speed, c.id, c.narration, c.voice ?? "", c.captionText ?? ""])).digest("hex");

export function resolveProvider(opts: NarrateOptions): TtsProvider {
  const provider = opts.provider ?? TTS_PROVIDERS[opts.ttsProvider || defaultTtsProvider()];
  if (!provider) throw new Error(`Unknown speech provider '${opts.ttsProvider}'`);
  const st = provider.status();
  if (!st.ok) throw new Error(`Speech provider '${provider.id}' is not available: ${st.reason}`);
  return provider;
}

/**
 * Speech and word timings of ONE clip (work/narr-<id>.mp3 and words-<id>.json). It needs only the text, the voice and the clip's
 * planned seconds, never the clip itself, so the video run does it while the other clips are still being made.
 * Returns null for a clip with no line.
 */
export async function narrateClip(storageRoot: string, plan: ShortPlan, c: ShortPlan["clips"][number], opts: NarrateOptions = {}, provider: TtsProvider = resolveProvider(opts)): Promise<NarrationResult | null> {
  const P = runPaths(storageRoot, plan.id);
  const room = c.seconds - plan.narration.delay - 0.2;
  if (!c.narration.trim()) return null;
  const mp3 = path.join(P.work, `narr-${c.id}.mp3`);
  const wf = path.join(P.work, `words-${c.id}.json`);
  const hashFile = path.join(P.work, `narr-${c.id}.hash`);
  const hash = narrationHash(plan, c);
  if (!opts.force && fs.existsSync(mp3) && fs.existsSync(wf)) {
    // A hash file from an earlier run says what the speech was made from; with no hash file (older runs, tests) the files are trusted.
    let same = true;
    try {
      same = fs.readFileSync(hashFile, "utf-8").trim() === hash;
    } catch {
      same = true;
    }
    if (same) {
      const d = (await probe(mp3)).duration;
      return { clipId: c.id, seconds: d, room, fits: d <= room, skipped: true };
    }
  }
  fs.rmSync(`${mp3}.words.json`, { force: true }); // a stale timing file from another voice must never be reused
  const say = (speed: number) => provider.synthesize({ text: c.narration, outFile: mp3, voice: c.voice || plan.narration.voice, model: plan.narration.model, instructions: plan.narration.instructions, speed });
  await say(plan.narration.speed);
  // A line that is too long for its shot (voices differ in pace: one Urdu voice is about 25% slower than another) is spoken
  // again a little faster, up to 1.3x, instead of running into the next shot.
  const first = (await probe(mp3)).duration;
  if (first > room && room > 0) {
    const faster = Math.min(1.3, plan.narration.speed * (first / room) * 1.04);
    if (faster > plan.narration.speed + 0.02) {
      fs.rmSync(`${mp3}.words.json`, { force: true });
      await say(Math.round(faster * 100) / 100);
    }
  }
  // Edge voices come with exact word timings (no OpenAI call); other voices are transcribed with Whisper.
  let heard: Word[] | null = null;
  if (!opts.transcribe) {
    try {
      const own = JSON.parse(fs.readFileSync(`${mp3}.words.json`, "utf-8")) as Word[];
      if (Array.isArray(own) && own.length) heard = own;
    } catch {
      heard = null;
    }
  }
  const d = (await probe(mp3)).duration;
  if (!heard) {
    if (c.captionText) {
      // Urdu and Hindi: no OpenAI call; spread the caption words over the spoken part of the file.
      heard = [{ word: "", start: 0.05, end: Math.max(0.2, d - 0.05) }];
    } else heard = await (opts.transcribe ?? transcribeWords)(mp3);
  }
  // Captions use the Roman words when given; they take the timings of the spoken words (one for one, else by length).
  fs.writeFileSync(wf, JSON.stringify(alignScript(c.captionText || c.narration, heard), null, 2));
  fs.writeFileSync(hashFile, hash);
  return { clipId: c.id, seconds: d, room, fits: d <= room };
}

/** True when the clip's line is already spoken and timed from the current text and voice: no speech server is needed for it. */
export function narrationCurrent(storageRoot: string, plan: ShortPlan, c: ShortPlan["clips"][number]): boolean {
  if (!c.narration.trim()) return true;
  const P = runPaths(storageRoot, plan.id);
  const mp3 = path.join(P.work, `narr-${c.id}.mp3`);
  if (!fs.existsSync(mp3) || !fs.existsSync(path.join(P.work, `words-${c.id}.json`))) return false;
  try {
    return fs.readFileSync(path.join(P.work, `narr-${c.id}.hash`), "utf-8").trim() === narrationHash(plan, c);
  } catch {
    return false;
  }
}

export async function narrate(storageRoot: string, plan: ShortPlan, opts: NarrateOptions = {}): Promise<NarrationResult[]> {
  if (plan.narration.mode !== "tts") return [];
  const provider = resolveProvider(opts);
  const out: NarrationResult[] = [];
  for (const c of plan.clips) {
    const r = await narrateClip(storageRoot, plan, c, opts, provider);
    if (r) out.push(r);
  }
  return out;
}
