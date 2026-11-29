// The Voices module: take storage, the cast, the voice library and the HTTP routes. Real files, real ffmpeg, a real HTTP server on a free
// port. VoiceStudio itself is not called here (it needs the Colab GPU); that path is checked by hand against the live server.

import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import express, { type NextFunction, type Request, type Response } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../src/errors";
import { listEdgeVoices } from "../src/providers/voices";
import { voicesRouter } from "../src/routes/voices";
import { ff } from "../src/shorts/ffmpeg";
import { CAST_SLOTS, REFERENCE_SENTENCE, SAMPLE_LINES, assignedSlots, buildLibrary, readCast, writeCast } from "../src/voice/lab";
import { readVoiceSettings, writeVoiceSettings } from "../src/voice/settings";
import { audioPathFor, deleteTake, getTake, listTakes, newTakeId, patchTake, saveTake, type Take } from "../src/voice/takes";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "vlab-test-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const sample = (over: Partial<Take> = {}): Take => {
  const id = newTakeId();
  return {
    id,
    createdAt: new Date(Date.now() + Math.floor(Math.random() * 1000)).toISOString(),
    language: "hi",
    text: "नमस्ते दोस्तों",
    engine: "edge",
    voiceId: "hi-IN-SwaraNeural",
    voiceName: "Swara",
    settings: { speed: 1 },
    seconds: 1.2,
    madeMs: 900,
    timingsFrom: "edge",
    words: [{ word: "नमस्ते", start: 0, end: 0.6 }],
    rating: null,
    note: "",
    file: `${id}.mp3`,
    ...over,
  };
};

beforeEach(() => {
  process.env.VOICE_LAB_DIR = path.join(root, `takes-${Math.random().toString(36).slice(2)}`);
  process.env.VOICE_SETTINGS_FILE = path.join(root, `settings-${Math.random().toString(36).slice(2)}.json`);
  delete process.env.VOICESTUDIO_URL;
});

describe("take storage (real files)", () => {
  it("saves, reads back, lists newest first and filters by language, voice and rating", () => {
    const a = sample({ language: "hi", createdAt: "2026-11-28T10:00:00.000Z" });
    const b = sample({ language: "ur", voiceId: "ur-PK-UzmaNeural", createdAt: "2026-11-28T11:00:00.000Z" });
    saveTake(a);
    saveTake(b);
    expect(getTake(a.id)?.text).toBe("नमस्ते दोस्तों");
    expect(listTakes().map((t) => t.id)).toEqual([b.id, a.id]);
    expect(listTakes({ language: "hi" }).map((t) => t.id)).toEqual([a.id]);
    expect(listTakes({ voiceId: "ur-PK-UzmaNeural" }).map((t) => t.id)).toEqual([b.id]);
    patchTake(a.id, { rating: 5 });
    expect(listTakes({ minRating: 4 }).map((t) => t.id)).toEqual([a.id]);
  });

  it("gives an older VoiceStudio take a clarity score from the words the recogniser stored (the garbled real take scores very low)", () => {
    const t = sample({ engine: "voicestudio", timingsFrom: "recognized", text: "क्या तुमने कभी सोचा है कि पुरानी लाइब्रेरी के दरवाज़े के पीछे क्या छिपा है", words: ["कुई", "कुई", "कुई", "कुई"].map((w, i) => ({ word: w, start: i * 0.4, end: i * 0.4 + 0.4 })) });
    delete (t as any).match;
    saveTake(t);
    expect(getTake(t.id)?.match).toBeLessThan(0.15);
    const good = sample({ engine: "voicestudio", timingsFrom: "recognized", text: "नमस्ते दोस्तों", words: [{ word: "नमस्ते", start: 0, end: 0.5 }, { word: "दोस्तों", start: 0.5, end: 1 }] });
    saveTake(good);
    expect(getTake(good.id)?.match).toBe(1);
    const edge = sample({ engine: "edge" });
    saveTake(edge);
    expect(getTake(edge.id)?.match ?? null).toBeNull(); // Microsoft takes are not measured
  });

  it("keeps the rating between 1 and 5, trims the note, and can clear the rating", () => {
    const t = sample();
    saveTake(t);
    expect(patchTake(t.id, { rating: 9 })?.rating).toBe(5);
    expect(patchTake(t.id, { rating: 0 })?.rating).toBe(1);
    expect(patchTake(t.id, { note: "x".repeat(900) })?.note.length).toBe(500);
    expect(patchTake(t.id, { rating: null })?.rating).toBeNull();
  });

  it("deletes the record and the audio file, and refuses ids that are not take ids (no path tricks)", () => {
    const t = sample();
    saveTake(t);
    fs.writeFileSync(audioPathFor(t.id), "audio");
    expect(deleteTake(t.id)).toBe(true);
    expect(fs.existsSync(audioPathFor(t.id))).toBe(false);
    expect(getTake(t.id)).toBeNull();
    expect(getTake("../../etc/passwd")).toBeNull();
    expect(deleteTake("..\\..\\x")).toBe(false);
  });

  it("skips a broken record instead of failing the whole list", () => {
    saveTake(sample());
    fs.writeFileSync(path.join(process.env.VOICE_LAB_DIR as string, "aaaaaaaaaaaa.json"), "{ not json");
    expect(listTakes()).toHaveLength(1);
  });
});

describe("the cast (which voice speaks each role, per language)", () => {
  it("is separate for each language and falls back to the old plain slot key", () => {
    writeVoiceSettings({ voices: { narrator: "old-narrator" } });
    expect(readCast("hi").narrator).toBe("old-narrator"); // the plain key still works
    writeCast("hi", { narrator: "hi-nar", "female-0": "hi-fem" });
    writeCast("ur", { narrator: "ur-nar" });
    expect(readCast("hi")).toMatchObject({ narrator: "hi-nar", "female-0": "hi-fem" });
    expect(readCast("ur").narrator).toBe("ur-nar");
    expect(readCast("en").narrator).toBe("old-narrator");
    expect(readVoiceSettings().voices["hi:narrator"]).toBe("hi-nar");
  });

  it("clears a slot with an empty id, ignores unknown slots, and tells which slots a voice fills", () => {
    writeCast("hi", { narrator: "v1", "male-0": "v1", "female-0": "v2", bogus: "v3" });
    expect(readCast("hi")).not.toHaveProperty("bogus");
    expect(assignedSlots("hi")).toEqual({ v1: ["narrator", "male-0"], v2: ["female-0"] });
    writeCast("hi", { narrator: "" });
    expect(readCast("hi")).not.toHaveProperty("narrator");
  });
});

describe("sample lines and the voice library", () => {
  it("has native lines for all three languages and a reference sentence in each", () => {
    for (const l of ["hi", "ur", "en"] as const) {
      expect(SAMPLE_LINES[l].length).toBeGreaterThanOrEqual(4);
      expect(REFERENCE_SENTENCE[l].length).toBeGreaterThan(20);
    }
    expect(SAMPLE_LINES.hi[0].text).toMatch(/[ऀ-ॿ]/); // Devanagari
    expect(SAMPLE_LINES.ur[0].text).toMatch(/[؀-ۿ]/); // Arabic script
    expect(SAMPLE_LINES.en[0].text).toMatch(/^[\x20-\x7E]+$/); // plain English
  });

  it("lists each Edge voice of a language once, with its gender", () => {
    const hi = listEdgeVoices("hi");
    expect(hi.map((v) => v.id)).toEqual(["hi-IN-MadhurNeural", "hi-IN-SwaraNeural"]);
    expect(hi.find((v) => v.id === "hi-IN-SwaraNeural")?.gender).toBe("female");
    const ur = listEdgeVoices("ur");
    expect(new Set(ur.map((v) => v.id)).size).toBe(ur.length);
    expect(ur.length).toBeGreaterThanOrEqual(3);
  });

  it("without a server the library still shows the Microsoft voices, with the slots they fill", async () => {
    writeCast("hi", { narrator: "hi-IN-MadhurNeural" });
    const lib = await buildLibrary("hi", false);
    expect(lib.voices.every((v) => v.engine === "edge")).toBe(true);
    expect(lib.voices.find((v) => v.id === "hi-IN-MadhurNeural")?.slots).toEqual(["narrator"]);
    expect(lib.voices.find((v) => v.id === "hi-IN-SwaraNeural")?.slots).toEqual([]);
  });

  it("knows the five cast slots", () => {
    expect([...CAST_SLOTS]).toEqual(["narrator", "male-0", "male-1", "female-0", "female-1"]);
  });
});

describe("HTTP routes (a real server)", () => {
  let server: http.Server;
  let url = "";
  beforeAll(async () => {
    const app = express();
    const small = express.json({ limit: "2mb" });
    app.use((req, res, next) => (req.path === "/api/voices/clone" ? next() : small(req, res, next)));
    app.use("/api/voices", voicesRouter);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
      res.status(500).json({ error: String(err) });
    });
    server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    url = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  afterAll(() => server.close());

  const call = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(url + p, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* audio */
    }
    return { status: r.status, json, headers: r.headers, bytes: text.length };
  };

  it("status says VoiceStudio is not set up", async () => {
    const r = await call("GET", "/api/voices/status");
    expect(r.status).toBe(200);
    expect(r.json.configured).toBe(false);
    expect(r.json.online).toBe(false);
  });

  it("the languages route answers at once, without asking the server, with sample lines for hi, ur and en", async () => {
    writeVoiceSettings({ provider: "voicestudio", voicestudioUrl: "http://127.0.0.1:1" }); // an address that never answers
    const t0 = Date.now();
    const r = await call("GET", "/api/voices/languages");
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(r.json.languages.map((l: any) => l.id)).toEqual(["hi", "ur", "en"]);
    expect(r.json.languages[0].lines.length).toBeGreaterThan(3);
    expect(r.json.slots).toContain("narrator");
  });

  it("a server that does not answer cannot hold the status or the library for long (capped), and the Microsoft voices still show", async () => {
    writeVoiceSettings({ provider: "voicestudio", voicestudioUrl: "http://127.0.0.1:1" });
    const t0 = Date.now();
    const lib = await call("GET", "/api/voices/library?lang=hi");
    expect(Date.now() - t0).toBeLessThan(2500); // the library never waits long for the server
    expect(lib.json.voices.some((v: any) => v.engine === "edge")).toBe(true);
    const t1 = Date.now();
    const st = await call("GET", "/api/voices/status");
    expect(Date.now() - t1).toBeLessThan(8000);
    expect(st.json.online).toBe(false);
    // asked again, the library answers at once from the last known state
    const t2 = Date.now();
    await call("GET", "/api/voices/library?lang=ur");
    expect(Date.now() - t2).toBeLessThan(500);
  }, 30000);

  it("rejects an unknown language, an empty text and a missing voice with a readable 400", async () => {
    expect((await call("GET", "/api/voices/library?lang=fr")).status).toBe(400);
    const bad = await call("POST", "/api/voices/takes", { text: "", language: "hi", voice: { engine: "edge", id: "x" } });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toMatch(/text/);
    expect((await call("POST", "/api/voices/takes", { text: "hello", language: "hi" })).status).toBe(400);
  });

  it("will not clone a voice without the consent confirmation", async () => {
    const r = await call("POST", "/api/voices/clone", { name: "x", language: "hi", referenceText: "hello there", audioBase64: "A".repeat(200), consent: false });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/consent|own voice|rights/i);
  });

  it("lists, rates, streams and deletes a take (real mp3)", async () => {
    const t = sample({ voiceName: "Swara" });
    saveTake(t);
    await ff(["-f", "lavfi", "-i", "sine=frequency=300:sample_rate=24000:duration=1", "-c:a", "libmp3lame", audioPathFor(t.id)]);

    const list = await call("GET", "/api/voices/takes?lang=hi");
    expect(list.json.takes.map((x: any) => x.id)).toContain(t.id);

    const rated = await call("PATCH", `/api/voices/takes/${t.id}`, { rating: 4, note: "natural" });
    expect(rated.json.rating).toBe(4);
    expect((await call("PATCH", `/api/voices/takes/${t.id}`, { rating: 8 })).status).toBe(400);

    const audio = await fetch(`${url}/api/voices/takes/${t.id}/audio`, { headers: { Range: "bytes=0-99" } });
    expect(audio.status).toBe(206); // a range request works, so the player can seek
    expect(audio.headers.get("content-type")).toContain("audio/mpeg");

    expect((await call("DELETE", `/api/voices/takes/${t.id}`)).status).toBe(200);
    expect((await call("GET", `/api/voices/takes/${t.id}/audio`)).status).toBe(404);
    expect((await call("DELETE", `/api/voices/takes/${t.id}`)).status).toBe(404);
  });

  it("keeps the generation settings per language, clears one with null, and rejects values out of range", async () => {
    const put = await call("PUT", "/api/voices/generation", { language: "hi", speed: 1.1, guidance: 3, steps: 24 });
    expect(put.json.generation).toEqual({ speed: 1.1, guidance: 3, steps: 24 });
    expect((await call("GET", "/api/voices/generation?lang=hi")).json.generation.steps).toBe(24);
    expect((await call("GET", "/api/voices/generation?lang=ur")).json.generation).toEqual({});
    const cleared = await call("PUT", "/api/voices/generation", { language: "hi", guidance: null });
    expect(cleared.json.generation).toEqual({ speed: 1.1, steps: 24 });
    expect((await call("PUT", "/api/voices/generation", { language: "hi", steps: 500 })).status).toBe(400);
    expect(readVoiceSettings().generation.hi.speed).toBe(1.1); // persisted in the settings file
  });

  it("saves and reads the cast per language", async () => {
    const put = await call("PUT", "/api/voices/cast", { language: "ur", cast: { narrator: "x1", "female-0": "x2" } });
    expect(put.json.cast).toMatchObject({ narrator: "x1", "female-0": "x2" });
    expect((await call("GET", "/api/voices/cast?lang=ur")).json.cast.narrator).toBe("x1");
    expect((await call("GET", "/api/voices/cast?lang=hi")).json.cast).not.toHaveProperty("female-0");
  });
});
