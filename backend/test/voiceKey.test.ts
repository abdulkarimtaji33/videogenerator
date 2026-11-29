// The VoiceStudio key changes every Colab session. It is read at call time (storage/voice-key.txt first, then the environment), so a new
// session needs no backend restart. Real files, a real HTTP server that records the headers it receives, and the real set-voicestudio.js.

import { execFile } from "child_process";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { promisify } from "util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readVoiceKey } from "../src/voice/key";
import { writeVoiceSettings } from "../src/voice/settings";
import { generateStandard, listProfiles } from "../src/voice/vsclient";

const run = promisify(execFile);
const root = fs.mkdtempSync(path.join(os.tmpdir(), "vkey-test-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

let server: http.Server;
let url = "";
const seen: { path: string; authorization?: string; xiApiKey?: string }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push({ path: req.url ?? "", authorization: req.headers["authorization"] as string | undefined, xiApiKey: req.headers["xi-api-key"] as string | undefined });
    req.resume();
    if (req.url?.startsWith("/elevenlabs/v1/voices")) return res.end(JSON.stringify({ voices: [{ voice_id: "default", name: "Default" }] }));
    if (req.url?.startsWith("/elevenlabs/v1/text-to-speech")) return res.end(Buffer.alloc(4000, 7));
    res.setHeader("Content-Type", "application/json");
    res.end("[]");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(() => server.close());

let keyFile = "";
beforeEach(() => {
  seen.length = 0;
  keyFile = path.join(root, `key-${Math.random().toString(36).slice(2)}.txt`);
  process.env.VOICESTUDIO_KEY_FILE = keyFile;
  process.env.VOICESTUDIO_API_KEY = "env-key";
  process.env.VOICE_SETTINGS_FILE = path.join(root, `s-${Math.random().toString(36).slice(2)}.json`);
  writeVoiceSettings({ provider: "voicestudio", voicestudioUrl: url });
});

describe("readVoiceKey", () => {
  it("prefers the key file, trims it, and falls back to the environment when the file is missing, empty or blank", () => {
    expect(readVoiceKey()).toBe("env-key"); // no file yet
    fs.writeFileSync(keyFile, "  file-key-1  \n");
    expect(readVoiceKey()).toBe("file-key-1");
    fs.writeFileSync(keyFile, "   \n");
    expect(readVoiceKey()).toBe("env-key");
    fs.writeFileSync(keyFile, "");
    expect(readVoiceKey()).toBe("env-key");
    delete process.env.VOICESTUDIO_API_KEY;
    expect(readVoiceKey()).toBe("");
  });
});

describe("the key is read at call time (a new Colab session needs no backend restart)", () => {
  it("sends the current key as a Bearer token and as xi-api-key, and picks up a changed key on the very next call", async () => {
    fs.writeFileSync(keyFile, "session-A\n");
    await listProfiles();
    expect(seen.at(-1)).toMatchObject({ path: "/profiles", authorization: "Bearer session-A" });

    fs.writeFileSync(keyFile, "session-B\n"); // a new session: only the file changes
    await listProfiles();
    expect(seen.at(-1)?.authorization).toBe("Bearer session-B");

    await generateStandard({ text: "नमस्ते", language: "hi", voiceId: "default", speed: 1, model: "eleven_multilingual_v2" });
    const tts = seen.at(-1);
    expect(tts?.path).toContain("/elevenlabs/v1/text-to-speech/default");
    expect(tts?.xiApiKey).toBe("session-B");
    expect(tts?.authorization).toBeUndefined(); // the ElevenLabs-style route gets xi-api-key only
  });

  it("uses the environment variable when there is no key file, and sends no key header when there is no key at all", async () => {
    await listProfiles();
    expect(seen.at(-1)?.authorization).toBe("Bearer env-key");
    delete process.env.VOICESTUDIO_API_KEY;
    await listProfiles();
    expect(seen.at(-1)?.authorization).toBeUndefined();
  });
});

describe("node scripts/set-voicestudio.js --key-file (the real script)", () => {
  it("copies the key from a file into storage/voice-key.txt, never prints it or puts it in voice-settings.json, and uses it to check the server", async () => {
    const cwd = fs.mkdtempSync(path.join(root, "cwd-"));
    const src = path.join(cwd, "session-key.txt");
    fs.writeFileSync(src, "brand-new-session-key\n");
    const script = path.resolve(__dirname, "..", "scripts", "set-voicestudio.js");
    const env = { ...process.env, VOICESTUDIO_API_KEY: "", VOICESTUDIO_KEY_FILE: "", VOICE_SETTINGS_FILE: "" };
    const { stdout } = await run(process.execPath, [script, url, "--key-file", src], { cwd, env, timeout: 60_000 });

    const stored = fs.readFileSync(path.join(cwd, "storage", "voice-key.txt"), "utf-8").trim();
    expect(stored).toBe("brand-new-session-key");
    expect(stdout).not.toContain("brand-new-session-key"); // not printed
    expect(stdout).toMatch(/key saved to .*voice-key\.txt/);
    expect(fs.readFileSync(path.join(cwd, "storage", "voice-settings.json"), "utf-8")).not.toContain("brand-new-session-key");
    expect(stdout).toMatch(/server answers: 1 voice/);
    expect(seen.at(-1)).toMatchObject({ path: "/elevenlabs/v1/voices", xiApiKey: "brand-new-session-key" }); // the check used the new key
  }, 90_000);

  it("refuses an empty or missing key file with a clear error and leaves the old key alone", async () => {
    const cwd = fs.mkdtempSync(path.join(root, "cwd-"));
    fs.mkdirSync(path.join(cwd, "storage"));
    fs.writeFileSync(path.join(cwd, "storage", "voice-key.txt"), "old-key\n");
    const empty = path.join(cwd, "empty.txt");
    fs.writeFileSync(empty, "  \n");
    const script = path.resolve(__dirname, "..", "scripts", "set-voicestudio.js");
    const env = { ...process.env, VOICESTUDIO_API_KEY: "", VOICESTUDIO_KEY_FILE: "", VOICE_SETTINGS_FILE: "" };
    await expect(run(process.execPath, [script, url, "--key-file", empty], { cwd, env })).rejects.toMatchObject({ stderr: expect.stringMatching(/empty/) });
    await expect(run(process.execPath, [script, url, "--key-file", path.join(cwd, "nope.txt")], { cwd, env })).rejects.toBeTruthy();
    expect(fs.readFileSync(path.join(cwd, "storage", "voice-key.txt"), "utf-8").trim()).toBe("old-key");
  }, 60_000);
});
