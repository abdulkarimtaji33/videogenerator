import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { speechSpan, voiceIdFor } from "../src/providers/voicestudio";
import { narratorVoice, voiceFor, voiceSlot } from "../src/providers/voices";
import { defaultTtsProvider } from "../src/providers";
import { readVoiceSettings, writeVoiceSettings } from "../src/voice/settings";
import { ff } from "../src/shorts/ffmpeg";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-test-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("voice slots (which VoiceStudio voice a speaker gets)", () => {
  it("maps the Edge-style voice ids to narrator / male-N / female-N", () => {
    expect(voiceSlot(narratorVoice("ur"))).toMatchObject({ role: "narrator", slot: "narrator", lang: "ur" });
    expect(voiceSlot("ur-IN-SalmanNeural")).toMatchObject({ role: "male", slot: "male-0", lang: "ur" });
    expect(voiceSlot("ur-PK-UzmaNeural")).toMatchObject({ role: "female", slot: "female-0", lang: "ur" });
    expect(voiceSlot("ur-IN-GulNeural")).toMatchObject({ role: "female", slot: "female-1" });
    expect(voiceSlot("hi-IN-SwaraNeural")).toMatchObject({ role: "female", lang: "hi" });
    expect(voiceSlot("en-GB-RyanNeural")).toMatchObject({ role: "male", lang: "en" });
    expect(voiceSlot("onyx")).toMatchObject({ role: "narrator", lang: "en" }); // an OpenAI voice name: the narrator slot
  });

  it("two characters of a story land in different slots", () => {
    const cast = [{ key: "a", gender: "female" as const }, { key: "b", gender: "male" as const }];
    expect(voiceSlot(voiceFor("ur", "a", cast)).slot).toBe("female-0");
    expect(voiceSlot(voiceFor("ur", "b", cast)).slot).toBe("male-0");
    expect(voiceSlot(voiceFor("ur", "narrator", cast)).slot).toBe("narrator");
  });

  it("looks up '<language>:<slot>' first, so each language has its own cast", () => {
    const v = { "hi:narrator": "hi-nar", narrator: "any-nar", "hi:female": "hi-fem", female: "any-fem", "ur:narrator": "ur-nar" };
    expect(voiceIdFor("hi-IN-MadhurNeural", v)).toBe("hi-nar");
    expect(voiceIdFor("ur-PK-AsadNeural", v)).toBe("ur-nar");
    expect(voiceIdFor("en-US-AndrewMultilingualNeural", v)).toBe("any-nar"); // no English entry: the plain slot
    expect(voiceIdFor("hi-IN-SwaraNeural", v)).toBe("hi-fem"); // no hi:female-0: the language's role
    expect(voiceIdFor("ur-PK-UzmaNeural", v)).toBe("any-fem"); // no ur:female: the plain role
  });

  it("picks the slot's voice, else the role's, else the engine's default voice", () => {
    expect(voiceIdFor("ur-PK-UzmaNeural", { "female-0": "uzma1", female: "anyfemale" })).toBe("uzma1");
    expect(voiceIdFor("ur-PK-UzmaNeural", { female: "anyfemale" })).toBe("anyfemale");
    expect(voiceIdFor("ur-PK-UzmaNeural", {})).toBe("default");
    expect(voiceIdFor(narratorVoice("hi"), { narrator: "nar" })).toBe("nar");
  });
});

describe("speech settings and the default engine", () => {
  beforeEach(() => {
    process.env.VOICE_SETTINGS_FILE = path.join(dir, `v-${Math.random().toString(36).slice(2)}.json`);
    delete process.env.VOICESTUDIO_URL;
    delete process.env.VOICE_PROVIDER;
    delete process.env.TTS_PROVIDER;
  });

  it("uses Edge until a VoiceStudio address is saved, then VoiceStudio", () => {
    expect(readVoiceSettings().provider).toBe("edge");
    expect(defaultTtsProvider()).toBe("edge");
    writeVoiceSettings({ provider: "voicestudio", voicestudioUrl: "https://example.test/" });
    expect(readVoiceSettings().voicestudioUrl).toBe("https://example.test"); // trailing slash removed
    expect(defaultTtsProvider()).toBe("voicestudio");
    writeVoiceSettings({ provider: "edge" });
    expect(defaultTtsProvider()).toBe("edge");
  });

  it("TTS_PROVIDER in the environment wins, and an address without the provider choice does not switch", () => {
    writeVoiceSettings({ provider: "edge", voicestudioUrl: "https://example.test" });
    expect(defaultTtsProvider()).toBe("edge");
    process.env.TTS_PROVIDER = "voicestudio";
    expect(defaultTtsProvider()).toBe("voicestudio");
  });

  it("never stores the API key in the settings file", () => {
    process.env.VOICESTUDIO_API_KEY = "secret-key-123";
    writeVoiceSettings({ provider: "voicestudio", voicestudioUrl: "https://example.test" });
    expect(fs.readFileSync(process.env.VOICE_SETTINGS_FILE as string, "utf-8")).not.toContain("secret-key-123");
    delete process.env.VOICESTUDIO_API_KEY;
  });
});

describe("finding the speech inside a recording (real audio, real ffmpeg)", () => {
  it("finds where a tone starts and ends when there is silence before and after it", async () => {
    const f = path.join(dir, "span.wav");
    // 1.0 s silence, 2.0 s tone, 1.5 s silence
    await ff([
      "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-f", "lavfi", "-i", "sine=frequency=300:sample_rate=24000", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono",
      "-filter_complex", "[0:a]atrim=0:1.0[a];[1:a]atrim=0:2.0[b];[2:a]atrim=0:1.5[c];[a][b][c]concat=n=3:v=0:a=1[out]",
      "-map", "[out]", f,
    ]);
    const s = await speechSpan(f);
    expect(s.duration).toBeGreaterThan(4.4);
    expect(s.start).toBeGreaterThan(0.85);
    expect(s.start).toBeLessThan(1.15);
    expect(s.end).toBeGreaterThan(2.85);
    expect(s.end).toBeLessThan(3.2);
  }, 60000);

  it("returns the whole file when there is no silence to cut", async () => {
    const f = path.join(dir, "tone.wav");
    await ff(["-f", "lavfi", "-i", "sine=frequency=300:sample_rate=24000", "-t", "2", f]);
    const s = await speechSpan(f);
    expect(s.start).toBeLessThan(0.1);
    expect(s.end).toBeGreaterThan(1.9);
  }, 60000);
});

// Failure replies a real VoiceStudio cannot be made to give on demand (a licence gate, a server error): a tiny local server stands in for
// those cases only. The success path (real audio) is checked by hand against the live Colab server.
describe("speech synthesis failures", () => {
  let server: import("http").Server;
  let url = "";
  const hits: string[] = [];
  let elevenStatus = 403;
  let generateStatus = 500;
  beforeAll(async () => {
    const http = await import("http");
    server = http.createServer((req, res) => {
      hits.push(`${req.method} ${req.url}`);
      req.resume();
      if (req.url === "/health") return res.end('{"status":"ok"}');
      const status = req.url === "/generate" ? generateStatus : req.url?.startsWith("/elevenlabs/") ? elevenStatus : 404;
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: { code: status === 403 ? "model_licence_required" : "failed" } }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    url = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  afterAll(() => server.close());

  beforeEach(() => {
    process.env.VOICE_SETTINGS_FILE = path.join(dir, `f-${Math.random().toString(36).slice(2)}.json`);
    hits.length = 0;
  });

  const req = (file: string) => ({ text: "नमस्ते", outFile: path.join(dir, file), voice: "hi-IN-MadhurNeural", model: "", instructions: "", speed: 1 });

  it("uses the standard (ElevenLabs-style) route by default and reports a licence gate as it is, never touching /generate", async () => {
    const { synthesizeVoiceStudio } = await import("../src/providers/voicestudio");
    writeVoiceSettings({ provider: "voicestudio", voicestudioUrl: url });
    elevenStatus = 403;
    await expect(synthesizeVoiceStudio(req("gate.mp3"))).rejects.toMatchObject({ status: 403 });
    expect(hits.some((h) => h.includes("/generate"))).toBe(false);
    expect(hits.some((h) => h.includes("/elevenlabs/v1/text-to-speech"))).toBe(true);
  });

  it("uses the native /generate route only when guidance or steps were set for the language, and falls back to the standard route when it fails", async () => {
    const { synthesizeVoiceStudio } = await import("../src/providers/voicestudio");
    writeVoiceSettings({ provider: "voicestudio", voicestudioUrl: url, generation: { hi: { guidance: 3 } } });
    elevenStatus = 404;
    generateStatus = 500;
    await expect(synthesizeVoiceStudio(req("fallback.mp3"))).rejects.toMatchObject({ status: 404 });
    expect(hits.some((h) => h.includes("/generate"))).toBe(true);
    expect(hits.some((h) => h.includes("/elevenlabs/v1/text-to-speech"))).toBe(true);
  }, 30000);

  it("a licence gate on the native route is reported as it is, without trying the other route", async () => {
    const { synthesizeVoiceStudio } = await import("../src/providers/voicestudio");
    writeVoiceSettings({ provider: "voicestudio", voicestudioUrl: url, generation: { hi: { steps: 24 } } });
    generateStatus = 403;
    await expect(synthesizeVoiceStudio(req("gate2.mp3"))).rejects.toMatchObject({ status: 403 });
    expect(hits.some((h) => h.includes("/elevenlabs/"))).toBe(false);
  });
});
