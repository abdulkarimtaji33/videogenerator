// Calls to the VoiceStudio server that the Voices module needs beyond plain text-to-speech: voice profiles, voice design, the archetype
// catalog, cloning, and the server's own /generate route. Everything goes through net/httpx (an address that really answers) and uses the
// Bearer key, read at call time (voice/key.ts: storage/voice-key.txt, else VOICESTUDIO_API_KEY), which is never sent to the browser.

import { httpx, multipart, type HttpxResponse } from "../net/httpx";
import { VoiceStudioError } from "./errors";
import { readVoiceKey } from "./key";
import { readVoiceSettings } from "./settings";

const base = () => readVoiceSettings().voicestudioUrl;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const authHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({
  ...(readVoiceKey() ? { Authorization: `Bearer ${readVoiceKey()}` } : {}),
  ...extra,
});

/** One request; a refused or stalled connection is retried a few times (the tunnel can blink). Error statuses are returned, not thrown. */
async function send(method: "GET" | "POST" | "PUT" | "DELETE", path: string, opts: { headers?: Record<string, string>; body?: string | Buffer; elevenlabsKey?: boolean } = {}, timeoutMs = 60_000, tries = 3): Promise<HttpxResponse> {
  if (!base()) throw new VoiceStudioError("The VoiceStudio address is not set. Run: node scripts/set-voicestudio.js <url>");
  // The ElevenLabs-style routes want the key as xi-api-key; every other route wants it as a Bearer token.
  const headers = opts.elevenlabsKey ? { ...(readVoiceKey() ? { "xi-api-key": readVoiceKey() } : {}), ...(opts.headers ?? {}) } : authHeaders(opts.headers);
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await httpx(`${base()}${path}`, { method: method as any, headers, body: opts.body }, timeoutMs);
    } catch (e) {
      last = e;
      await sleep(800 * (i + 1));
    }
  }
  throw new VoiceStudioError(`VoiceStudio did not answer (${(last as any)?.code || (last as Error)?.message || last}). Is the Colab server running and is the address current?`);
}

function fail(r: HttpxResponse, what: string): never {
  let detail = r.text().slice(0, 300);
  try {
    const j = r.json();
    detail = typeof j?.detail === "string" ? j.detail : j?.detail?.message || j?.detail?.code || j?.error || detail;
  } catch {
    /* not JSON */
  }
  throw new VoiceStudioError(`${what}: ${r.status} ${detail}`, r.status);
}

export async function vsJson<T = any>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, timeoutMs = 60_000): Promise<T> {
  const r = await send(method, path, body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, timeoutMs);
  if (!r.ok) fail(r, `${method} ${path}`);
  return (r.text() ? r.json() : {}) as T;
}

export async function vsBytes(path: string, timeoutMs = 120_000): Promise<{ body: Buffer; contentType: string }> {
  const r = await send("GET", path, {}, timeoutMs);
  if (!r.ok) fail(r, `GET ${path}`);
  return { body: r.body, contentType: "audio/wav" };
}

export interface VsProfile {
  id: string;
  name: string;
  instruct: string;
  language: string;
  seed: number | null;
  kind: string;
}

const normalizeProfile = (p: any): VsProfile => ({
  id: String(p.id ?? p.profile_id),
  name: String(p.name ?? p.id),
  instruct: String(p.instruct ?? ""),
  language: String(p.language ?? "Auto"),
  seed: Number.isFinite(Number(p.seed)) && p.seed !== null ? Number(p.seed) : null,
  kind: String(p.kind ?? (p.ref_audio_path && !p.instruct ? "clone" : "design")),
});

export async function listProfiles(): Promise<VsProfile[]> {
  const j: any = await vsJson("GET", "/profiles");
  const arr: any[] = Array.isArray(j) ? j : j.profiles ?? j.items ?? [];
  return arr.map(normalizeProfile);
}

export async function describeVoice(description: string): Promise<{ attrs: Record<string, string>; instruct: string; matched: any[]; unmatched: string[] }> {
  const j: any = await vsJson("POST", "/design/describe", { description });
  return { attrs: j.attrs ?? {}, instruct: j.instruct ?? "", matched: j.matched ?? [], unmatched: j.unmatched ?? [] };
}

export async function createDesignProfile(o: { name: string; attrs: Record<string, string>; instruct: string; seed: number; language: string; refText: string }): Promise<VsProfile> {
  const m = multipart({ name: o.name, kind: "design", vd_states: JSON.stringify(o.attrs), instruct: o.instruct, seed: String(o.seed), language: o.language, ref_text: o.refText });
  const r = await send("POST", "/profiles", { headers: { "Content-Type": m.contentType }, body: m.body }, 180_000, 2);
  if (!r.ok) fail(r, "create voice");
  return normalizeProfile(r.json());
}

export async function createCloneProfile(o: { name: string; audio: Buffer; filename: string; mime: string; refText: string; language: string }): Promise<VsProfile> {
  const m = multipart({ name: o.name, kind: "clone", ref_text: o.refText, language: o.language }, { name: "ref_audio", filename: o.filename, type: o.mime, data: o.audio });
  const r = await send("POST", "/profiles", { headers: { "Content-Type": m.contentType }, body: m.body }, 180_000, 2);
  if (!r.ok) fail(r, "clone voice");
  return normalizeProfile(r.json());
}

export async function updateProfile(id: string, patch: { name?: string; language?: string; instruct?: string }): Promise<VsProfile> {
  return normalizeProfile(await vsJson("PUT", `/profiles/${encodeURIComponent(id)}`, patch));
}

export async function deleteProfile(id: string): Promise<void> {
  await vsJson("DELETE", `/profiles/${encodeURIComponent(id)}`);
}

export interface GenerateOptions {
  text: string;
  language: string;
  profileId: string;
  speed: number;
  guidance?: number;
  steps?: number;
  seed?: number | null;
}

/** The server's own speech route: returns a WAV and tells how long the speech is and how long it took to make. */
export async function generateWav(o: GenerateOptions): Promise<{ wav: Buffer; seconds: number; genSeconds: number; seed: number | null }> {
  const fields: Record<string, string> = { text: o.text, language: o.language, speed: String(o.speed) };
  if (o.profileId && o.profileId !== "default") fields.profile_id = o.profileId;
  if (o.guidance !== undefined) fields.guidance_scale = String(o.guidance);
  if (o.steps !== undefined) fields.num_step = String(o.steps);
  if (o.seed !== undefined && o.seed !== null) fields.seed = String(o.seed);
  const m = multipart(fields);
  // A fresh server loads the model on the first request (minutes), so the wait is long.
  const r = await send("POST", "/generate", { headers: { "Content-Type": m.contentType }, body: m.body }, 600_000, 2);
  if (!r.ok) fail(r, "generate speech");
  if (r.body.length < 2000) throw new VoiceStudioError("VoiceStudio returned no usable audio.");
  const h = r.headers;
  return { wav: r.body, seconds: Number(h["x-audio-duration"]) || 0, genSeconds: Number(h["x-gen-time"]) || 0, seed: h["x-seed"] !== undefined ? Number(h["x-seed"]) : null };
}

/**
 * The standard route: the ElevenLabs-compatible text-to-speech route, returning an mp3. This is the route the finished Hindi samples came
 * from, and the speech recogniser heard those back correctly (measured). The native /generate route, called the same way, returned very short
 * garbled speech for Hindi in a measured take, so it is only used when asked for (experimental).
 */
export async function generateStandard(o: { text: string; language: string; voiceId: string; speed: number; model: string }): Promise<{ mp3: Buffer }> {
  const body = JSON.stringify({ text: o.text, model_id: o.model, language_code: o.language, voice_settings: { speed: o.speed } });
  const r = await send("POST", `/elevenlabs/v1/text-to-speech/${encodeURIComponent(o.voiceId || "default")}?output_format=mp3_44100_128`, { headers: { "Content-Type": "application/json" }, body, elevenlabsKey: true }, 600_000, 2);
  if (!r.ok) fail(r, "generate speech");
  if (r.body.length < 2000) throw new VoiceStudioError("VoiceStudio returned no usable audio.");
  return { mp3: r.body };
}

export async function catalog(params: Record<string, string>): Promise<any> {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v !== undefined)).toString();
  return vsJson("GET", `/archetypes${qs ? `?${qs}` : ""}`);
}

export const catalogCategories = () => vsJson("GET", "/archetypes/categories");

export const useArchetype = (id: string, body: Record<string, unknown> = {}) => vsJson("POST", `/archetypes/${encodeURIComponent(id)}/use`, body, 120_000);

export const installedModels = async (): Promise<{ repo_id: string; installed: boolean; role?: string }[]> => {
  const j: any = await vsJson("GET", "/models");
  const arr: any[] = Array.isArray(j) ? j : j.models ?? j.items ?? [];
  return arr.map((m) => ({ repo_id: String(m.repo_id), installed: !!m.installed, role: m.role }));
};
