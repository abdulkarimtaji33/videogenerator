// Voice takes: every sample made in the Voices module (a voice saying a line) is kept as an audio file plus a small JSON record, so the
// owner can compare, rate and come back to them. Files live in storage/voice-lab/takes (git-ignored); the folder can be changed for tests.

import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { LanguageId } from "../providers/voices";
import { wordMatch } from "./match";

export interface TakeWord {
  word: string;
  start: number;
  end: number;
}

export interface TakeSettings {
  /** VoiceStudio route: "standard" (the ElevenLabs-style route, default) or "native" (/generate: guidance and steps, experimental). */
  route?: "standard" | "native";
  speed: number;
  guidance?: number;
  steps?: number;
  seed?: number | null;
}

export interface Take {
  id: string;
  createdAt: string;
  language: LanguageId;
  text: string;
  /** "voicestudio" or "edge". */
  engine: "voicestudio" | "edge";
  voiceId: string;
  voiceName: string;
  settings: TakeSettings;
  /** Length of the speech in seconds. */
  seconds: number;
  /** How long the voice took to make. */
  madeMs: number;
  /** Where the words come from: the speech recogniser, Edge's own marks, or "none" when only estimates were possible. */
  timingsFrom: "recognized" | "edge" | "none";
  words: TakeWord[];
  /** 0 to 1: how many of the written words the speech recogniser heard back (clarity, not nativeness). null when it was not measured. */
  match?: number | null;
  /** 1 to 5, set by the owner. */
  rating: number | null;
  note: string;
  /** File name of the audio inside the takes folder. */
  file: string;
  error?: string;
}

export const takesDir = () => process.env.VOICE_LAB_DIR || path.join(process.cwd(), "storage", "voice-lab", "takes");

const safeId = (id: string) => /^[a-f0-9]{12}$/.test(id);
const jsonFile = (id: string) => path.join(takesDir(), `${id}.json`);

export function newTakeId(): string {
  return crypto.randomBytes(6).toString("hex");
}

export function audioPathFor(id: string): string {
  return path.join(takesDir(), `${id}.mp3`);
}

export function saveTake(t: Take): void {
  fs.mkdirSync(takesDir(), { recursive: true });
  fs.writeFileSync(jsonFile(t.id), JSON.stringify(t, null, 2));
}

export function getTake(id: string): Take | null {
  if (!safeId(id)) return null;
  try {
    const t = JSON.parse(fs.readFileSync(jsonFile(id), "utf-8")) as Take;
    // Takes made before the clarity score existed get one from the words the recogniser stored with them.
    if (t.match === undefined && t.engine === "voicestudio" && t.timingsFrom === "recognized" && t.words.length) t.match = wordMatch(t.text, t.words.map((w) => w.word));
    return t;
  } catch {
    return null;
  }
}

export interface TakeFilter {
  language?: LanguageId;
  voiceId?: string;
  minRating?: number;
}

/** Newest first. A broken record is skipped, never thrown. */
export function listTakes(filter: TakeFilter = {}): Take[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(takesDir()).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const out: Take[] = [];
  for (const n of names) {
    const t = getTake(n.replace(/\.json$/, ""));
    if (!t) continue;
    if (filter.language && t.language !== filter.language) continue;
    if (filter.voiceId && t.voiceId !== filter.voiceId) continue;
    if (filter.minRating && (t.rating ?? 0) < filter.minRating) continue;
    out.push(t);
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function patchTake(id: string, patch: { rating?: number | null; note?: string }): Take | null {
  const t = getTake(id);
  if (!t) return null;
  if (patch.rating !== undefined) t.rating = patch.rating === null ? null : Math.min(5, Math.max(1, Math.round(patch.rating)));
  if (patch.note !== undefined) t.note = patch.note.slice(0, 500);
  saveTake(t);
  return t;
}

export function deleteTake(id: string): boolean {
  const t = getTake(id);
  if (!t) return false;
  fs.rmSync(jsonFile(id), { force: true });
  fs.rmSync(path.join(takesDir(), t.file), { force: true });
  return true;
}
