// The Voices module's API (/api/voices). The browser never talks to VoiceStudio directly: this router does, with the key from backend/.env.

import fs from "fs";
import { Router } from "express";
import express from "express";
import { z } from "zod";
import { asyncHandler } from "../asyncHandler";
import { AppError } from "../errors";
import { LANGUAGE_LABEL, isLanguage, type LanguageId } from "../providers/voices";
import { voiceStudioHealth, type VoiceStudioHealth } from "../providers/voicestudio";
import { readVoiceSettings, writeVoiceSettings } from "../voice/settings";
import { CAST_SLOTS, REFERENCE_SENTENCE, SAMPLE_LINES, buildLibrary, makeTake, readCast, writeCast } from "../voice/lab";
import { audioPathFor, deleteTake, getTake, listTakes, patchTake } from "../voice/takes";
import { catalog, catalogCategories, createCloneProfile, createDesignProfile, deleteProfile, describeVoice, installedModels, updateProfile, useArchetype, vsBytes } from "../voice/vsclient";
import { parseBody } from "./util";

export const voicesRouter = Router();

const lang = (v: unknown): LanguageId => {
  if (!isLanguage(v)) throw new AppError("language must be en, hi or ur", 400);
  return v;
};
const langOr = (v: unknown, fallback: LanguageId = "hi"): LanguageId => (v === undefined || v === "" ? fallback : lang(v));

/**
 * The server's health, but never slower than a few seconds and not asked again for a moment: a down GPU server must not make the whole
 * page wait (the sample lines and the Microsoft voices do not need it).
 */
let healthCache: { url: string; at: number; value: VoiceStudioHealth } | null = null;
let healthRefresh: Promise<VoiceStudioHealth> | null = null;

function refreshHealth(url: string): Promise<VoiceStudioHealth> {
  if (healthRefresh) return healthRefresh;
  healthRefresh = (async () => {
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<VoiceStudioHealth>((r) => {
      timer = setTimeout(() => r({ online: false, detail: "VoiceStudio is taking too long to answer.", keyOk: null, voices: [] }), 6000);
    });
    try {
      const value = await Promise.race([voiceStudioHealth(), slow]);
      healthCache = { url, at: Date.now(), value };
      return value;
    } finally {
      if (timer) clearTimeout(timer);
      healthRefresh = null;
    }
  })();
  return healthRefresh;
}

/**
 * Fresh for 15 s. When older, the last known answer is returned at once and refreshed in the background (so a page is never held up);
 * only the very first call waits, for at most `maxWaitMs`, and answers "offline for now" if the server has not answered by then.
 */
async function quickHealth(maxWaitMs = 6000): Promise<VoiceStudioHealth | null> {
  const url = readVoiceSettings().voicestudioUrl;
  if (!url) return null;
  if (healthCache && healthCache.url === url) {
    if (Date.now() - healthCache.at >= 15_000) void refreshHealth(url);
    return healthCache.value;
  }
  const wait = new Promise<VoiceStudioHealth>((r) => setTimeout(() => r({ online: false, detail: "Still checking the VoiceStudio server…", keyOk: null, voices: [] }), maxWaitMs));
  return Promise.race([refreshHealth(url), wait]);
}

/** Instant: the sample lines and reference sentence of each language, and the cast slots. */
voicesRouter.get("/languages", (_req, res) => {
  res.json({ languages: (["hi", "ur", "en"] as LanguageId[]).map((id) => ({ id, label: LANGUAGE_LABEL[id], lines: SAMPLE_LINES[id], referenceSentence: REFERENCE_SENTENCE[id] })), slots: CAST_SLOTS });
});

let modelsCache: { at: number; value: { omnivoice: boolean; asr: boolean } } | null = null;

/** Server status and the models that are installed. */
voicesRouter.get(
  "/status",
  asyncHandler(async (_req, res) => {
    const s = readVoiceSettings();
    const h = await quickHealth();
    let models = modelsCache?.value ?? null;
    if (h?.online && h.keyOk !== false) {
      // /models is a big reply (about 97 KB) that a tunnel can cut or slow down, so it is fetched in the background:
      // the page gets the last known answer at once and the next poll gets the fresh one.
      if (!modelsCache || Date.now() - modelsCache.at > 60_000) {
        const job = installedModels()
          .then((m) => {
            modelsCache = { at: Date.now(), value: { omnivoice: m.some((x) => x.repo_id === "k2-fsa/OmniVoice" && x.installed), asr: m.some((x) => x.role === "ASR" && x.installed) } };
          })
          .catch(() => {
            /* the status card still shows the server as online */
          });
        await Promise.race([job, new Promise((r) => setTimeout(r, 3000))]);
        models = modelsCache?.value ?? null;
      }
    } else {
      modelsCache = null;
    }
    res.json({
      configured: !!s.voicestudioUrl,
      online: !!h?.online && h.keyOk !== false,
      detail: h ? h.detail : "No VoiceStudio address is set.",
      device: h?.device ?? null,
      engine: h?.engine ?? null,
      models,
    });
  })
);

voicesRouter.get(
  "/library",
  asyncHandler(async (req, res) => {
    const l = langOr(req.query.lang);
    const h = await quickHealth(1500); // the Microsoft voices need no server, so this never holds the page up for long
    res.json(await buildLibrary(l, !!h?.online && h.keyOk !== false));
  })
);

// ---- takes ----
const takeBody = z.object({
  text: z.string().trim().min(1).max(1500),
  language: z.enum(["en", "hi", "ur"]),
  voice: z.object({ engine: z.enum(["voicestudio", "edge"]), id: z.string().min(1).max(120), name: z.string().max(120).optional() }),
  settings: z
    .object({
      route: z.enum(["standard", "native"]).optional(),
      speed: z.number().min(0.6).max(1.6).default(1),
      guidance: z.number().min(0).max(10).optional(),
      steps: z.number().int().min(4).max(64).optional(),
      seed: z.number().int().min(0).max(2147483647).nullable().optional(),
    })
    .default({ speed: 1 }),
});

/** One take = one voice saying one line. The page calls this once per voice so it can show progress and keep going when one fails. */
voicesRouter.post(
  "/takes",
  asyncHandler(async (req, res) => {
    const b = parseBody(takeBody, req.body);
    try {
      res.json(await makeTake(b));
    } catch (e: any) {
      throw new AppError(String(e?.message || e).slice(0, 400), 502);
    }
  })
);

voicesRouter.get("/takes", (req, res) => {
  const minRating = Number(req.query.minRating);
  res.json({
    takes: listTakes({
      language: req.query.lang ? lang(req.query.lang) : undefined,
      voiceId: typeof req.query.voiceId === "string" ? req.query.voiceId : undefined,
      minRating: Number.isFinite(minRating) && minRating > 0 ? minRating : undefined,
    }),
  });
});

voicesRouter.get("/takes/:id/audio", (req, res) => {
  const t = getTake(req.params.id);
  const file = t ? audioPathFor(t.id) : "";
  if (!t || !fs.existsSync(file)) throw new AppError("take not found", 404);
  res.type("audio/mpeg").sendFile(file); // sendFile answers range requests, so seeking works
});

voicesRouter.patch("/takes/:id", (req, res) => {
  const b = parseBody(z.object({ rating: z.number().int().min(1).max(5).nullable().optional(), note: z.string().max(500).optional() }), req.body);
  const t = patchTake(req.params.id, b);
  if (!t) throw new AppError("take not found", 404);
  res.json(t);
});

voicesRouter.delete("/takes/:id", (req, res) => {
  if (!deleteTake(req.params.id)) throw new AppError("take not found", 404);
  res.json({ ok: true });
});

// ---- voice design ----
voicesRouter.post(
  "/design/preview",
  asyncHandler(async (req, res) => {
    const b = parseBody(z.object({ description: z.string().trim().min(2).max(300) }), req.body);
    res.json(await describeVoice(b.description));
  })
);

voicesRouter.post(
  "/design",
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({
        name: z.string().trim().min(1).max(60),
        description: z.string().trim().min(2).max(300),
        language: z.enum(["en", "hi", "ur"]),
        seed: z.number().int().min(0).max(2147483647).default(42),
        referenceText: z.string().trim().max(300).optional(),
      }),
      req.body
    );
    const d = await describeVoice(b.description);
    // The reference sample is spoken in the voice's own language: an English sample is the most likely reason a "Hindi" voice sounds wrong.
    const profile = await createDesignProfile({ name: b.name, attrs: d.attrs, instruct: d.instruct, seed: b.seed, language: b.language, refText: b.referenceText || REFERENCE_SENTENCE[b.language] });
    res.json({ profile, describe: d });
  })
);

voicesRouter.put(
  "/profiles/:id",
  asyncHandler(async (req, res) => {
    const b = parseBody(z.object({ name: z.string().trim().min(1).max(60).optional(), language: z.string().max(20).optional(), instruct: z.string().max(300).optional() }), req.body);
    res.json(await updateProfile(req.params.id, b));
  })
);

voicesRouter.delete(
  "/profiles/:id",
  asyncHandler(async (req, res) => {
    if (req.params.id === "default" || req.params.id === "demo0001") throw new AppError("This built-in voice cannot be deleted.", 400);
    await deleteProfile(req.params.id);
    res.json({ ok: true });
  })
);

// ---- catalog (several hundred ready-made voices on the server) ----
voicesRouter.get(
  "/catalog",
  asyncHandler(async (req, res) => {
    const pick = (k: string) => (typeof req.query[k] === "string" ? (req.query[k] as string) : "");
    res.json(await catalog({ q: pick("q"), gender: pick("gender"), age: pick("age"), pitch: pick("pitch"), accent: pick("accent"), lang: pick("lang"), use_case: pick("use_case"), limit: pick("limit") || "24", offset: pick("offset") }));
  })
);
voicesRouter.get("/catalog/categories", asyncHandler(async (_req, res) => res.json(await catalogCategories())));
voicesRouter.get(
  "/catalog/:id/preview",
  asyncHandler(async (req, res) => {
    const a = await vsBytes(`/archetypes/${encodeURIComponent(req.params.id)}/preview`);
    res.type(a.contentType).send(a.body);
  })
);
voicesRouter.post(
  "/catalog/:id/use",
  asyncHandler(async (req, res) => {
    res.json(await useArchetype(req.params.id));
  })
);

// ---- cloning: only with the person's confirmation that the voice is theirs or they have the rights ----
voicesRouter.post(
  "/clone",
  express.json({ limit: "25mb" }),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({
        name: z.string().trim().min(1).max(60),
        language: z.enum(["en", "hi", "ur"]),
        referenceText: z.string().trim().min(2).max(500),
        audioBase64: z.string().min(100),
        filename: z.string().max(120).default("reference.wav"),
        mime: z.string().max(60).default("audio/wav"),
        consent: z.literal(true, { error: "Confirm that this is your own voice, or that you have the rights to clone it." }),
      }),
      req.body
    );
    const audio = Buffer.from(b.audioBase64, "base64");
    if (audio.length < 3000) throw new AppError("The reference audio is too short or not valid.", 400);
    res.json({ profile: await createCloneProfile({ name: b.name, audio, filename: b.filename, mime: b.mime, refText: b.referenceText, language: b.language }) });
  })
);

// ---- generation settings used for videos, per language ----
voicesRouter.get("/generation", (req, res) => {
  const l = langOr(req.query.lang);
  res.json({ language: l, generation: readVoiceSettings().generation[l] ?? {} });
});

voicesRouter.put("/generation", (req, res) => {
  const b = parseBody(
    z.object({
      language: z.enum(["en", "hi", "ur"]),
      speed: z.number().min(0.6).max(1.6).nullable().optional(),
      guidance: z.number().min(0).max(10).nullable().optional(),
      steps: z.number().int().min(4).max(64).nullable().optional(),
    }),
    req.body
  );
  const all = { ...readVoiceSettings().generation };
  const cur = { ...(all[b.language] ?? {}) };
  for (const k of ["speed", "guidance", "steps"] as const) {
    if (b[k] === null) delete cur[k];
    else if (b[k] !== undefined) cur[k] = b[k] as number;
  }
  all[b.language] = cur;
  writeVoiceSettings({ generation: all });
  res.json({ language: b.language, generation: cur });
});

// ---- cast: which voice speaks each role of a video, per language ----
voicesRouter.get("/cast", (req, res) => res.json({ language: langOr(req.query.lang), slots: CAST_SLOTS, cast: readCast(langOr(req.query.lang)) }));

voicesRouter.put("/cast", (req, res) => {
  const b = parseBody(z.object({ language: z.enum(["en", "hi", "ur"]), cast: z.record(z.string(), z.string().max(120)) }), req.body);
  res.json({ language: b.language, slots: CAST_SLOTS, cast: writeCast(b.language, b.cast) });
});
