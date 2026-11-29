// API client and types for the Voices module (/api/voices). Same backend and error style as lib/studio.ts.
import { api } from "./studio";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4501";

export type Lang = "hi" | "ur" | "en";

export interface SampleLine {
  id: string;
  label: string;
  text: string;
}

export interface LangInfo {
  id: Lang;
  label: string;
  lines: SampleLine[];
  referenceSentence: string;
}

export interface VoiceStatus {
  configured: boolean;
  online: boolean;
  detail: string;
  device: string | null;
  engine: string | null;
  models: { omnivoice: boolean; asr: boolean } | null;
}

export interface LanguagesInfo {
  languages: LangInfo[];
  slots: string[];
}

export interface LibraryVoice {
  engine: "voicestudio" | "edge";
  id: string;
  name: string;
  language: string;
  gender?: "male" | "female";
  instruct?: string;
  kind?: string;
  seed?: number | null;
  slots: string[];
}

export interface TakeWord {
  word: string;
  start: number;
  end: number;
}

export interface TakeSettings {
  /** VoiceStudio route: "standard" (default) or "native" (experimental: guidance and steps). */
  route?: "standard" | "native";
  speed: number;
  guidance?: number;
  steps?: number;
  seed?: number | null;
}

export interface Take {
  id: string;
  createdAt: string;
  language: Lang;
  text: string;
  engine: "voicestudio" | "edge";
  voiceId: string;
  voiceName: string;
  settings: TakeSettings;
  seconds: number;
  madeMs: number;
  timingsFrom: "recognized" | "edge" | "none";
  words: TakeWord[];
  /** 0 to 1: share of the written words the speech recogniser heard back (clarity, not nativeness); null when not measured. */
  match?: number | null;
  rating: number | null;
  note: string;
  file: string;
}

export interface VoiceRef {
  engine: "voicestudio" | "edge";
  id: string;
  name?: string;
}

export interface DescribeResult {
  attrs: Record<string, string>;
  instruct: string;
  matched: { category: string; token: string; phrase: string }[];
  unmatched: string[];
}

export interface CatalogItem {
  id: string;
  name?: string;
  instruct?: string;
  [k: string]: unknown;
}

export const takeAudioUrl = (id: string) => `${API_URL}/api/voices/takes/${id}/audio`;
export const catalogPreviewUrl = (id: string) => `${API_URL}/api/voices/catalog/${encodeURIComponent(id)}/preview`;

export const fetchVoiceLabStatus = () => api<VoiceStatus>("GET", "/api/voices/status");
/** Instant (no server check): the sample lines per language and the cast slots. */
export const fetchLanguages = () => api<LanguagesInfo>("GET", "/api/voices/languages");
export const fetchLibrary = (lang: Lang) => api<{ voices: LibraryVoice[]; serverError?: string }>("GET", `/api/voices/library?lang=${lang}`);
export const makeTake = (body: { text: string; language: Lang; voice: VoiceRef; settings: TakeSettings }) => api<Take>("POST", "/api/voices/takes", body);
export const fetchTakes = (p: { lang?: Lang; minRating?: number } = {}) => {
  const q = new URLSearchParams();
  if (p.lang) q.set("lang", p.lang);
  if (p.minRating) q.set("minRating", String(p.minRating));
  return api<{ takes: Take[] }>("GET", `/api/voices/takes${q.toString() ? `?${q}` : ""}`);
};
export const rateTake = (id: string, patch: { rating?: number | null; note?: string }) => api<Take>("PATCH", `/api/voices/takes/${id}`, patch);
export const removeTake = (id: string) => api<{ ok: true }>("DELETE", `/api/voices/takes/${id}`);

export const previewDesign = (description: string) => api<DescribeResult>("POST", "/api/voices/design/preview", { description });
export const createDesign = (body: { name: string; description: string; language: Lang; seed: number; referenceText?: string }) => api<{ profile: LibraryVoice; describe: DescribeResult }>("POST", "/api/voices/design", body);
export const renameVoice = (id: string, patch: { name?: string; language?: string }) => api("PUT", `/api/voices/profiles/${encodeURIComponent(id)}`, patch);
export const removeVoice = (id: string) => api<{ ok: true }>("DELETE", `/api/voices/profiles/${encodeURIComponent(id)}`);

export const fetchCatalog = (p: Record<string, string>) => api<{ total: number; items: CatalogItem[] }>("GET", `/api/voices/catalog?${new URLSearchParams(Object.entries(p).filter(([, v]) => v)).toString()}`);
export const fetchCatalogCategories = () => api<{ id: string; name: string }[]>("GET", "/api/voices/catalog/categories");
export const useCatalogVoice = (id: string) => api("POST", `/api/voices/catalog/${encodeURIComponent(id)}/use`);

export const cloneVoice = (body: { name: string; language: Lang; referenceText: string; audioBase64: string; filename: string; mime: string; consent: true }) => api<{ profile: LibraryVoice }>("POST", "/api/voices/clone", body);

export const fetchCast = (lang: Lang) => api<{ language: Lang; slots: string[]; cast: Record<string, string> }>("GET", `/api/voices/cast?lang=${lang}`);
export const saveCast = (language: Lang, cast: Record<string, string>) => api<{ language: Lang; slots: string[]; cast: Record<string, string> }>("PUT", "/api/voices/cast", { language, cast });

export interface GenerationSettings {
  speed?: number;
  guidance?: number;
  steps?: number;
}
export const fetchGeneration = (lang: Lang) => api<{ language: Lang; generation: GenerationSettings }>("GET", `/api/voices/generation?lang=${lang}`);
export const saveGeneration = (language: Lang, patch: { speed?: number | null; guidance?: number | null; steps?: number | null }) => api<{ language: Lang; generation: GenerationSettings }>("PUT", "/api/voices/generation", { language, ...patch });

/** Reads a file or recording as base64 (without the data: prefix). */
export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("Couldn't read the file"));
    r.readAsDataURL(file);
  });
}

/** Text direction and a font stack that has the right script (system fonts only: no download, nothing to wait for). */
export function langStyle(lang: Lang): { dir: "ltr" | "rtl"; style: React.CSSProperties } {
  if (lang === "ur") return { dir: "rtl", style: { fontFamily: '"Noto Nastaliq Urdu","Jameel Noori Nastaleeq","Urdu Typesetting","Segoe UI",serif', lineHeight: 2.1 } };
  if (lang === "hi") return { dir: "ltr", style: { fontFamily: '"Noto Sans Devanagari","Nirmala UI","Mangal","Segoe UI",sans-serif', lineHeight: 1.7 } };
  return { dir: "ltr", style: {} };
}

export const LANG_NAME: Record<Lang, string> = { hi: "Hindi", ur: "Urdu", en: "English" };
export const LANG_NATIVE: Record<Lang, string> = { hi: "हिन्दी", ur: "اردو", en: "English" };
