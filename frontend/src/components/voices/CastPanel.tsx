"use client";
import { useEffect, useState } from "react";
import { fetchCast, fetchGeneration, makeTake, saveCast, saveGeneration, takeAudioUrl, LANG_NAME, type GenerationSettings, type Lang, type LangInfo, type LibraryVoice } from "@/lib/voices";
import { Button, Card, ErrorNote } from "@/components/ui";
import { playExclusive } from "./audio";
import { voiceKey } from "./ComparePanel";

const SLOT_LABEL: Record<string, string> = { narrator: "Narrator", "male-0": "Male 1", "male-1": "Male 2", "female-0": "Female 1", "female-1": "Female 2" };
const SLOT_HINT: Record<string, string> = { narrator: "The voice that tells the story", "male-0": "First male character", "male-1": "Second male character", "female-0": "First female character", "female-1": "Second female character" };

export default function CastPanel({ lang, info, voices, slots, online, version }: { lang: Lang; info: LangInfo | undefined; voices: LibraryVoice[]; slots: string[]; online: boolean; version: number }) {
  const [cast, setCast] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<GenerationSettings>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let dead = false;
    Promise.all([fetchCast(lang), fetchGeneration(lang)])
      .then(([c, g]) => {
        if (dead) return;
        setCast(c.cast);
        setSaved(c.cast);
        setGen(g.generation);
      })
      .catch((e) => !dead && setErr(e.message));
    return () => {
      dead = true;
    };
  }, [lang, version]);

  const dirty = JSON.stringify(cast) !== JSON.stringify(saved);
  const usable = voices.filter((v) => v.engine === "edge" || online);

  async function sample(slot: string) {
    const id = cast[slot];
    const v = voices.find((x) => x.id === id);
    if (!v) return;
    setBusy(slot);
    setErr(null);
    try {
      const line = info?.lines[0]?.text ?? "";
      const t = await makeTake({ text: line, language: lang, voice: { engine: v.engine, id: v.id, name: v.name }, settings: { speed: gen.speed ?? 1, guidance: gen.guidance, steps: gen.steps } });
      await playExclusive(new Audio(takeAudioUrl(t.id)));
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setErr(null);
    setMsg(null);
    try {
      const body: Record<string, string> = {};
      for (const s of slots) body[s] = cast[s] ?? "";
      const r = await saveCast(lang, body);
      setCast(r.cast);
      setSaved(r.cast);
      setMsg(`Saved. New ${LANG_NAME[lang]} videos use this cast.`);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function setG(patch: { speed?: number | null; guidance?: number | null; steps?: number | null }) {
    try {
      setGen((await saveGeneration(lang, patch)).generation);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
      <Card title={`${LANG_NAME[lang]} cast`} right={<Button onClick={save} disabled={!dirty}>{dirty ? "Save cast" : "Saved"}</Button>}>
        <p className="mb-4 text-sm text-muted-foreground">Who speaks in a {LANG_NAME[lang]} video. Characters get the voice of their gender; the narrator tells the story. Each language has its own cast.</p>
        <ul className="divide-y divide-border">
          {slots.map((s) => (
            <li key={s} className="flex flex-wrap items-center gap-3 py-3">
              <div className="w-32">
                <div className="text-sm font-medium">{SLOT_LABEL[s] ?? s}</div>
                <div className="text-xs text-muted-foreground">{SLOT_HINT[s]}</div>
              </div>
              <select value={cast[s] ?? ""} onChange={(e) => setCast((c) => ({ ...c, [s]: e.target.value }))} aria-label={`Voice for ${SLOT_LABEL[s] ?? s}`} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-accent">
                <option value="">Automatic (default voice)</option>
                {usable.map((v) => <option key={voiceKey(v)} value={v.id}>{v.name} · {v.engine === "voicestudio" ? "VoiceStudio" : "Microsoft"}</option>)}
              </select>
              <button type="button" disabled={!cast[s] || busy !== null} onClick={() => sample(s)} className="rounded-md border border-border px-3 py-2 text-xs font-medium hover:border-accent hover:text-accent disabled:opacity-40">
                {busy === s ? "Making…" : "▶ Hear"}
              </button>
            </li>
          ))}
        </ul>
        <ErrorNote error={err} />
        {msg && <p className="mt-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{msg}</p>}
      </Card>

      <Card title="How videos are spoken">
        <p className="mb-4 text-sm text-muted-foreground">Used for every {LANG_NAME[lang]} video, together with the cast. Speed works everywhere. Setting guidance or steps switches this language's VoiceStudio voices to the experimental native route (in a measured Hindi take it gave garbled speech): leave both on "server default" unless a comparison in Compare showed it is clearer.</p>
        <div className="space-y-4 text-sm">
          <label className="block">
            <span className="mb-1 flex justify-between font-medium">Speed <span className="text-muted-foreground">{(gen.speed ?? 1).toFixed(2)}×</span></span>
            <input type="range" min={0.7} max={1.4} step={0.05} value={gen.speed ?? 1} onChange={(e) => setGen((g) => ({ ...g, speed: Number(e.target.value) }))} onPointerUp={(e) => setG({ speed: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => setG({ speed: Number((e.target as HTMLInputElement).value) })} className="w-full accent-[var(--accent)]" />
          </label>
          <label className="block">
            <span className="mb-1 flex justify-between font-medium">Guidance <span className="text-muted-foreground">{gen.guidance === undefined ? "server default" : gen.guidance.toFixed(1)}</span></span>
            <input type="range" min={0} max={6} step={0.5} value={gen.guidance ?? 2} onChange={(e) => setGen((g) => ({ ...g, guidance: Number(e.target.value) }))} onPointerUp={(e) => setG({ guidance: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => setG({ guidance: Number((e.target as HTMLInputElement).value) })} className="w-full accent-[var(--accent)]" />
          </label>
          <label className="block">
            <span className="mb-1 flex justify-between font-medium">Quality steps <span className="text-muted-foreground">{gen.steps === undefined ? "server default" : gen.steps}</span></span>
            <input type="range" min={8} max={48} step={4} value={gen.steps ?? 16} onChange={(e) => setGen((g) => ({ ...g, steps: Number(e.target.value) }))} onPointerUp={(e) => setG({ steps: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => setG({ steps: Number((e.target as HTMLInputElement).value) })} className="w-full accent-[var(--accent)]" />
          </label>
          <button type="button" onClick={() => setG({ speed: null, guidance: null, steps: null })} className="text-xs text-muted-foreground hover:text-foreground">Reset to defaults</button>
        </div>
      </Card>
    </div>
  );
}
