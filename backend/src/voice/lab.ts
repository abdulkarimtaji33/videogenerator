// The Voices module's logic: sample lines per language, the combined voice library (VoiceStudio profiles and Microsoft Edge voices),
// making a "take" (one voice saying one line, kept with its timings), and the cast (which voice speaks each role of a video, per language).

import fs from "fs";
import os from "os";
import path from "path";
import { logger } from "../log";
import { synthesizeEdge, wordsFileFor } from "../providers/edge";
import { transcribeWords } from "../providers/voicestudio";
import { listEdgeVoices, type LanguageId } from "../providers/voices";
import { ff, probe } from "../shorts/ffmpeg";
import { readVoiceSettings, writeVoiceSettings } from "./settings";
import { audioPathFor, newTakeId, saveTake, type Take, type TakeSettings, type TakeWord } from "./takes";
import { wordMatch } from "./match";
import { generateStandard, generateWav, listProfiles } from "./vsclient";

export interface SampleLine {
  id: string;
  label: string;
  text: string;
}

/** Lines written natively for each language: a story opening, dialogue, an exclamation, numbers and a hook. */
export const SAMPLE_LINES: Record<LanguageId, SampleLine[]> = {
  hi: [
    { id: "narration", label: "Narration", text: "नमस्ते दोस्तों! आज मैं आपको एक ऐसी कहानी सुनाता हूँ जो आपको हैरान कर देगी।" },
    { id: "dialogue", label: "Dialogue", text: "क्या तुमने कभी सोचा है कि पुरानी लाइब्रेरी के दरवाज़े के पीछे क्या छिपा है?" },
    { id: "exclaim", label: "Excited", text: "अरे वाह! यह तो कमाल हो गया, मुझे यक़ीन ही नहीं हो रहा!" },
    { id: "numbers", label: "Numbers", text: "साल दो हज़ार छब्बीस में, पाँच सौ लोगों ने यह अनोखा सफ़र शुरू किया।" },
    { id: "hook", label: "Hook", text: "रुको! इससे पहले कि आप आगे बढ़ें, यह एक बात जान लीजिए।" },
  ],
  ur: [
    { id: "narration", label: "Narration", text: "السلام علیکم دوستو! آج میں آپ کو ایک ایسی کہانی سناتا ہوں جو آپ کو حیران کر دے گی۔" },
    { id: "dialogue", label: "Dialogue", text: "کیا تم نے کبھی سوچا ہے کہ پرانی لائبریری کے دروازے کے پیچھے کیا چھپا ہے؟" },
    { id: "exclaim", label: "Excited", text: "واہ! یہ تو کمال ہو گیا، مجھے یقین ہی نہیں آ رہا!" },
    { id: "numbers", label: "Numbers", text: "سن دو ہزار چھبیس میں، پانچ سو لوگوں نے یہ انوکھا سفر شروع کیا۔" },
    { id: "hook", label: "Hook", text: "رکیے! آگے بڑھنے سے پہلے یہ ایک بات جان لیجیے۔" },
  ],
  en: [
    { id: "narration", label: "Narration", text: "Hello friends! Today I'm going to tell you a story that will truly surprise you." },
    { id: "dialogue", label: "Dialogue", text: "Have you ever wondered what is hidden behind the old library door?" },
    { id: "exclaim", label: "Excited", text: "Wow! That was amazing, I can hardly believe it!" },
    { id: "numbers", label: "Numbers", text: "In 2026, five hundred people set off on this unusual journey." },
    { id: "hook", label: "Hook", text: "Wait! Before you go any further, there is one thing you should know." },
  ],
};

/** The sentence a newly designed voice says as its reference sample, in the voice's own language. */
export const REFERENCE_SENTENCE: Record<LanguageId, string> = {
  hi: "नमस्ते, यह मेरी आवाज़ का एक छोटा सा नमूना है। उम्मीद है आपको पसंद आएगा।",
  ur: "السلام علیکم، یہ میری آواز کا ایک چھوٹا سا نمونہ ہے۔ امید ہے آپ کو پسند آئے گا۔",
  en: "Hello, this is a short sample of my voice. I hope you like it.",
};

export const CAST_SLOTS = ["narrator", "male-0", "male-1", "female-0", "female-1"] as const;

export interface LibraryVoice {
  engine: "voicestudio" | "edge";
  id: string;
  name: string;
  language: string;
  gender?: "male" | "female";
  instruct?: string;
  kind?: string;
  seed?: number | null;
  /** Cast slots (for the requested language) this voice is assigned to. */
  slots: string[];
}

const castKey = (lang: LanguageId, slot: string) => `${lang}:${slot}`;

/** voice id -> slots it fills for a language, from voice-settings.json ("hi:narrator" first, plain "narrator" as the fallback). */
export function assignedSlots(lang: LanguageId): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [slot, id] of Object.entries(readCast(lang))) (out[id] = out[id] ?? []).push(slot);
  return out;
}

export function readCast(lang: LanguageId): Record<string, string> {
  const v = readVoiceSettings().voices;
  const out: Record<string, string> = {};
  for (const slot of CAST_SLOTS) {
    const id = v[castKey(lang, slot)] ?? v[slot];
    if (id) out[slot] = id;
  }
  return out;
}

/** Sets (or, with an empty id, clears) the voice of a slot for one language. */
export function writeCast(lang: LanguageId, cast: Record<string, string>): Record<string, string> {
  const voices = { ...readVoiceSettings().voices };
  for (const [slot, id] of Object.entries(cast)) {
    if (!(CAST_SLOTS as readonly string[]).includes(slot)) continue;
    if (id) voices[castKey(lang, slot)] = id;
    else delete voices[castKey(lang, slot)];
  }
  writeVoiceSettings({ voices });
  return readCast(lang);
}

export async function buildLibrary(lang: LanguageId, serverOnline: boolean): Promise<{ voices: LibraryVoice[]; serverError?: string }> {
  const slots = assignedSlots(lang);
  const out: LibraryVoice[] = [];
  let serverError: string | undefined;
  if (serverOnline) {
    try {
      for (const p of await listProfiles()) {
        out.push({ engine: "voicestudio", id: p.id, name: p.name, language: p.language, instruct: p.instruct, kind: p.kind, seed: p.seed, slots: slots[p.id] ?? [] });
      }
    } catch (e: any) {
      serverError = String(e?.message || e);
    }
  }
  for (const v of listEdgeVoices(lang)) {
    out.push({ engine: "edge", id: v.id, name: v.id.replace(/Neural$/, "").replace(/^[a-z]{2}-[A-Z]{2}-/, ""), language: lang, gender: v.gender, slots: slots[v.id] ?? [] });
  }
  return { voices: out, serverError };
}

export interface TakeRequest {
  text: string;
  language: LanguageId;
  voice: { engine: "voicestudio" | "edge"; id: string; name?: string };
  settings: TakeSettings;
}

const tmpFile = (ext: string) => path.join(os.tmpdir(), `vlab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`);

/** Makes one take. Throws with a clear message when the engine fails; nothing is saved then. */
export async function makeTake(req: TakeRequest): Promise<Take> {
  const id = newTakeId();
  const out = audioPathFor(id);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const t0 = Date.now();
  let words: TakeWord[] = [];
  let timingsFrom: Take["timingsFrom"] = "none";
  let seed = req.settings.seed ?? null;

  if (req.voice.engine === "edge") {
    await synthesizeEdge({ text: req.text, outFile: out, voice: req.voice.id, model: "", instructions: "", speed: req.settings.speed || 1 });
    try {
      words = JSON.parse(fs.readFileSync(wordsFileFor(out), "utf-8"));
      if (words.length) timingsFrom = "edge";
    } catch {
      /* no marks */
    }
    fs.rmSync(wordsFileFor(out), { force: true });
  } else if (req.settings.route === "native") {
    // Experimental: the server's own /generate route (guidance, steps, seed). In a measured Hindi take it returned short garbled speech.
    const g = await generateWav({ text: req.text, language: req.language, profileId: req.voice.id, speed: req.settings.speed || 1, guidance: req.settings.guidance, steps: req.settings.steps, seed: req.settings.seed });
    seed = g.seed ?? seed;
    const wav = tmpFile(".wav");
    fs.writeFileSync(wav, g.wav);
    try {
      await ff(["-y", "-i", wav, "-ac", "1", "-c:a", "libmp3lame", "-b:a", "128k", out]);
    } finally {
      fs.rmSync(wav, { force: true });
    }
  } else {
    const g = await generateStandard({ text: req.text, language: req.language, voiceId: req.voice.id, speed: req.settings.speed || 1, model: readVoiceSettings().voicestudioModel });
    fs.writeFileSync(out, g.mp3);
  }

  let match: number | null = null;
  if (req.voice.engine === "voicestudio") {
    try {
      words = await transcribeWords(out, req.language);
      if (words.length) {
        timingsFrom = "recognized";
        match = wordMatch(req.text, words.map((w) => w.word));
      }
    } catch (e) {
      logger.warn("voice lab: word timings failed", { error: String((e as Error)?.message ?? e).slice(0, 120) });
    }
  }

  const seconds = Math.round((await probe(out)).duration * 100) / 100;
  const take: Take = {
    id,
    createdAt: new Date().toISOString(),
    language: req.language,
    text: req.text,
    engine: req.voice.engine,
    voiceId: req.voice.id,
    voiceName: req.voice.name || req.voice.id,
    settings: { ...req.settings, seed },
    seconds,
    madeMs: Date.now() - t0,
    timingsFrom,
    words,
    match,
    rating: null,
    note: "",
    file: `${id}.mp3`,
  };
  saveTake(take);
  return take;
}
