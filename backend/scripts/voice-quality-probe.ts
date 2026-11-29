// Why does the Hindi not sound like real Hindi, and what helps? Makes comparable takes of ONE line with different settings and prints a
// table, so each idea is measured instead of guessed.  Needs the VoiceStudio server to be online.
//
//   npx tsx scripts/voice-quality-probe.ts [--lang hi|ur|en] [--line narration|dialogue|exclaim|numbers|hook]
//
// STATUS: written and type-checked, NOT yet run against the live server (the Colab GPU was down when it was written). Run it once the
// server is back and read the table before believing any variant is better.
//
// What it measures: how long each take took, how long the speech is for the words written (a very short take for a long line means the
// speech was cut off or garbled), and CLARITY: a speech-recognition model (Whisper) listens to the take and the script counts how many of
// the written words it heard back ("clear"). What it CANNOT measure is whether a voice sounds native or natural: only a speaker of the
// language can judge that, so every take is saved (see the file list at the end) and can be rated in the Voices page.
//
// Variants (all say the same line):
//   A   existing designed voice, STANDARD route (what videos use)
//   B   a new voice with the same description but a reference sample in the voice's own language, standard route
//   C   A on the NATIVE /generate route with language code "hi"        (a take like this was heard back as "कुई कुई कुई कुई")
//   D   A on the NATIVE route with the language NAME "Hindi"           (is the code the problem?)
//   E   catalog voices of this language, standard route (if the catalog has any)
//   F   Microsoft's native voice, the baseline
// Voices created on the server are listed at the end; delete them in the Voices page when done.

import "dotenv/config";
import fs from "fs";
import os from "os";
import path from "path";
import { voiceStudioHealth, transcribeWords } from "../src/providers/voicestudio";
import { listEdgeVoices, type LanguageId } from "../src/providers/voices";
import { ff, probe } from "../src/shorts/ffmpeg";
import { wordMatch } from "../src/voice/match";
import { REFERENCE_SENTENCE, SAMPLE_LINES, makeTake } from "../src/voice/lab";
import { audioPathFor, newTakeId, takesDir } from "../src/voice/takes";
import { catalog, createDesignProfile, describeVoice, generateWav, listProfiles, useArchetype } from "../src/voice/vsclient";

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const lang = arg("lang", "hi") as LanguageId;
const lineId = arg("line", "narration");
const SERVER_LANG: Record<LanguageId, string> = { hi: "Hindi", ur: "Urdu", en: "English" };

interface Row {
  variant: string;
  what: string;
  file?: string;
  seconds?: number;
  madeMs?: number;
  words?: number;
  match?: number | null;
  error?: string;
}

async function main() {
  const h = await voiceStudioHealth();
  if (!h.online) {
    console.log(`VoiceStudio is offline (${h.detail}). Start the Colab server first (kaggle/voicestudio-server.sh), then set the address: node scripts/set-voicestudio.js <url>`);
    process.exit(2);
  }
  const text = (SAMPLE_LINES[lang].find((l) => l.id === lineId) ?? SAMPLE_LINES[lang][0]).text;
  const writtenWords = text.split(/\s+/).filter(Boolean).length;
  console.log(`Language ${lang}, ${writtenWords} written words. Line: ${text}\n`);

  const rows: Row[] = [];
  const created: string[] = [];
  const add = async (variant: string, what: string, f: () => Promise<Omit<Row, "variant" | "what">>) => {
    process.stdout.write(`${variant}  ${what} ... `);
    try {
      const r = await f();
      rows.push({ variant, what, ...r });
      console.log(`${(r.seconds ?? 0).toFixed(1)} s`);
    } catch (e: any) {
      rows.push({ variant, what, error: String(e?.message || e).slice(0, 140) });
      console.log("FAILED");
    }
  };
  const viaTake = (id: string, name: string, route: "standard" | "native") => async () => {
    const t = await makeTake({ text, language: lang, voice: { engine: "voicestudio", id, name }, settings: { route, speed: 1 } });
    return { file: path.join(takesDir(), t.file), seconds: t.seconds, madeMs: t.madeMs, words: t.words.length, match: t.match ?? null };
  };

  // A: the existing designed voice on the standard route
  const profiles = await listProfiles();
  const old = profiles.find((p) => /female-0/.test(p.name)) ?? profiles.find((p) => p.id !== "default" && p.id !== "demo0001");
  if (old) await add("A", `${old.name}: standard route (what videos use)`, viaTake(old.id, old.name, "standard"));

  // B: a voice made with a reference sample in the voice's own language
  try {
    const d = await describeVoice("young adult female, high pitch");
    const stamp = Date.now().toString(36).slice(-4);
    const p = await createDesignProfile({ name: `probe-${lang}-${stamp}`, attrs: d.attrs, instruct: d.instruct, seed: 404, language: lang, refText: REFERENCE_SENTENCE[lang] });
    created.push(`${p.name} (${p.id})`);
    await add("B", `new voice, ${lang} reference sample: standard route`, viaTake(p.id, p.name, "standard"));
  } catch (e: any) {
    rows.push({ variant: "B", what: "new voice with a native reference sample", error: String(e?.message || e).slice(0, 140) });
  }

  // C and D: the native route, with the language as a code and as a name
  if (old) {
    await add("C", `${old.name}: NATIVE route, language="${lang}"`, viaTake(old.id, old.name, "native"));
    await add("D", `${old.name}: NATIVE route, language="${SERVER_LANG[lang]}"`, async () => {
      const t0 = Date.now();
      const g = await generateWav({ text, language: SERVER_LANG[lang], profileId: old.id, speed: 1 });
      const id = newTakeId();
      const wav = path.join(os.tmpdir(), `probe-${id}.wav`);
      const out = audioPathFor(id);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(wav, g.wav);
      await ff(["-y", "-i", wav, "-ac", "1", "-c:a", "libmp3lame", "-b:a", "128k", out]);
      fs.rmSync(wav, { force: true });
      const words = await transcribeWords(out, lang);
      return { file: out, seconds: (await probe(out)).duration, madeMs: Date.now() - t0, words: words.length, match: words.length ? wordMatch(text, words.map((w) => w.word)) : null };
    });
  }

  // E: the catalog's own voices for this language
  try {
    const c: any = await catalog({ lang: SERVER_LANG[lang], limit: "3" });
    const items: any[] = c.items ?? [];
    if (!items.length) rows.push({ variant: "E", what: `catalog voices for ${SERVER_LANG[lang]}`, error: "the catalog has none" });
    for (const it of items.slice(0, 2)) {
      const r: any = await useArchetype(it.id);
      const id = r?.id ?? r?.profile?.id ?? r?.profile_id;
      if (!id) {
        rows.push({ variant: "E", what: `catalog: ${it.name}`, error: "could not read the new profile id from the server's reply" });
        continue;
      }
      created.push(`${it.name} (${id})`);
      await add("E", `catalog: ${it.name}: standard route`, viaTake(String(id), it.name, "standard"));
    }
  } catch (e: any) {
    rows.push({ variant: "E", what: "catalog", error: String(e?.message || e).slice(0, 140) });
  }

  // F: Microsoft baseline
  const edge = listEdgeVoices(lang).find((v) => v.gender === "female") ?? listEdgeVoices(lang)[0];
  if (edge)
    await add("F", `Microsoft ${edge.id} (baseline)`, async () => {
      const t = await makeTake({ text, language: lang, voice: { engine: "edge", id: edge.id, name: edge.id }, settings: { speed: 1 } });
      return { file: path.join(takesDir(), t.file), seconds: t.seconds, madeMs: t.madeMs, words: t.words.length, match: null };
    });

  const typical = writtenWords / 2.5; // a rough guide: about 2.5 spoken words a second
  console.log(`\nvar  clarity  secs  (about ${typical.toFixed(1)} s expected)  made   words  what`);
  for (const r of rows) {
    if (r.error) {
      console.log(`${r.variant.padEnd(4)} ${"-".padEnd(8)} ${"-".padEnd(5)} ${"".padEnd(21)} ${"-".padEnd(6)} ${"-".padEnd(6)} ${r.what}: FAILED ${r.error}`);
      continue;
    }
    const m = r.match === null || r.match === undefined ? "n/a" : `${Math.round(r.match * 100)}%`;
    const short = (r.seconds ?? 0) < typical * 0.5 ? "  <- much shorter than the text needs" : "";
    console.log(`${r.variant.padEnd(4)} ${m.padEnd(8)} ${(r.seconds ?? 0).toFixed(1).padEnd(5)} ${"".padEnd(21)} ${`${((r.madeMs ?? 0) / 1000).toFixed(1)}s`.padEnd(6)} ${String(r.words ?? 0).padEnd(6)} ${r.what}${short}`);
  }
  console.log("\nListen to these (only a native speaker can judge the sound):");
  for (const r of rows) if (r.file) console.log(`  ${r.variant}  ${r.file}`);
  if (created.length) console.log(`\nVoices created on the server (delete them in the Voices page when done):\n  ${created.join("\n  ")}`);
  console.log("\n'clarity' = share of written words that a speech recogniser heard back. Garbled or cut-off speech scores low; it does not measure nativeness.");
}

void main();
