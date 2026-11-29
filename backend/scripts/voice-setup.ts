// Sets up a FRESH VoiceStudio server (a new Colab/Kaggle session) so the app can use it: installs the two models, accepts the OmniVoice
// licence (only with --accept-omnivoice-licence: it is CC-BY-NC, non-commercial; the owner allowed it on 2026-11-28), creates the five
// voices (narrator, male-0, male-1, female-0, female-1) with a reference sentence in the chosen language, and saves them as the cast.
//   npx tsx scripts/voice-setup.ts --accept-omnivoice-licence [--lang hi|ur|en] [--skip-models]
// The address comes from storage/voice-settings.json (node scripts/set-voicestudio.js <address>) and the key from the key file or .env.
import "dotenv/config";
import { logger } from "../src/log";
import { REFERENCE_SENTENCE, writeCast } from "../src/voice/lab";
import { LANGUAGE_IDS, type LanguageId } from "../src/providers/voices";
import { readVoiceSettings, writeVoiceSettings } from "../src/voice/settings";
import { createDesignProfile, describeVoice, installedModels, listProfiles, vsJson } from "../src/voice/vsclient";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(n);
const langArg = args[args.indexOf("--lang") + 1];
const lang: LanguageId = (LANGUAGE_IDS as string[]).includes(langArg) ? (langArg as LanguageId) : "hi";

const OMNIVOICE = "k2-fsa/OmniVoice";
const WHISPER = "deepdml/faster-whisper-large-v3-turbo-ct2";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

// The same five voices as before: the seed fixes each voice, so a new session can recreate it.
const VOICES: { slot: string; name: string; description: string; seed: number }[] = [
  { slot: "narrator", name: "sc-narrator", description: "deep calm adult male storyteller, low pitch", seed: 101 },
  { slot: "male-0", name: "sc-male-0", description: "young adult male, moderate pitch", seed: 202 },
  { slot: "male-1", name: "sc-male-1", description: "middle-aged male, low pitch", seed: 303 },
  { slot: "female-0", name: "sc-female-0", description: "young adult female, high pitch", seed: 404 },
  { slot: "female-1", name: "sc-female-1", description: "middle-aged female, moderate pitch", seed: 505 },
];

async function installModel(repo: string, needsLicence: boolean) {
  const have = (await installedModels()).find((m) => m.repo_id === repo);
  if (have?.installed) return say(`${repo}: already installed`);
  if (needsLicence) {
    if (!flag("--accept-omnivoice-licence")) throw new Error(`${repo} needs a licence acceptance: run again with --accept-omnivoice-licence (CC-BY-NC, non-commercial)`);
    const d: any = await vsJson("GET", `/models/licenses/details/${repo}`);
    if (d?.acceptance?.state !== "accepted") {
      await vsJson("POST", "/models/licenses/accept", { repo_id: repo, fingerprint: d.acceptance.fingerprint, accepted: true });
      say(`${repo}: licence accepted`);
    }
  }
  await vsJson("POST", "/models/install", { repo_id: repo }, 120_000);
  say(`${repo}: install started`);
}

async function waitInstalls(maxMin = 40) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMin * 60_000) {
    const s: any = await vsJson("GET", "/models/install/status");
    const jobs: any[] = s?.jobs ?? [];
    if (!jobs.length) return;
    say(jobs.map((j) => `${j.repo_id} ${Math.round(((j.bytes_done ?? 0) / (j.total_bytes || 1)) * 100)}% ${j.state}`).join(" | "));
    await sleep(10_000);
  }
  throw new Error("the model install did not finish in time");
}

async function main() {
  const s = readVoiceSettings();
  if (!s.voicestudioUrl) throw new Error("no VoiceStudio address: run node scripts/set-voicestudio.js <address> first");
  say(`server: ${s.voicestudioUrl.replace(/\/\/([a-z0-9-]{3}).*?\./, "//$1...")} ; language ${lang}`);

  if (!flag("--skip-models")) {
    await installModel(OMNIVOICE, true);
    await installModel(WHISPER, false);
    await waitInstalls();
    const m = await installedModels();
    say(`installed: OmniVoice ${m.find((x) => x.repo_id === OMNIVOICE)?.installed}, Whisper ${m.find((x) => x.repo_id === WHISPER)?.installed}`);
  }

  const existing = await listProfiles();
  const ids: Record<string, string> = {};
  for (const v of VOICES) {
    const name = `${v.name}-${lang}`;
    const found = existing.find((p) => p.name === name);
    if (found) {
      ids[v.slot] = found.id;
      say(`${name}: exists (${found.id})`);
      continue;
    }
    const d = await describeVoice(v.description);
    // The reference sample is spoken in the voice's own language (the first designs used an English sentence and "Auto").
    const p = await createDesignProfile({ name, attrs: d.attrs, instruct: d.instruct, seed: v.seed, language: lang, refText: REFERENCE_SENTENCE[lang] });
    ids[v.slot] = p.id;
    say(`${name}: created (${p.id})`);
  }

  writeCast(lang, ids);
  // Also keep the plain slot keys in step, so older code paths find the same voices.
  writeVoiceSettings({ voices: { ...readVoiceSettings().voices, ...ids } });
  say(`cast saved for ${lang}: ${Object.keys(ids).join(", ")}`);
  logger.info("voice setup done", { lang });
}

main().catch((e) => {
  console.error("FAILED:", e?.message || e);
  process.exit(1);
});
