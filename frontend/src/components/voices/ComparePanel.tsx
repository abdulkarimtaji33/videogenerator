"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { makeTake, takeAudioUrl, langStyle, LANG_NAME, type Lang, type LangInfo, type LibraryVoice, type Take, type TakeSettings } from "@/lib/voices";
import { Button, Card, ErrorNote } from "@/components/ui";
import TakeCard, { TakePending } from "./TakeCard";
import { playExclusive } from "./audio";

export const voiceKey = (v: { engine: string; id: string }) => `${v.engine}:${v.id}`;

interface Run {
  key: string;
  voice: LibraryVoice;
  state: "queued" | "making" | "done" | "error";
  take?: Take;
  error?: string;
}

export function VoiceChip({ voice, on, onClick }: { voice: LibraryVoice; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition ${on ? "border-accent bg-accent-soft text-foreground" : "border-border bg-surface text-muted-foreground hover:border-accent/60 hover:text-foreground"}`}
    >
      <span className={`h-2 w-2 rounded-full ${voice.engine === "voicestudio" ? "bg-accent" : "bg-muted-foreground"}`} aria-hidden="true" />
      <span className="max-w-[10rem] truncate">{voice.name}</span>
      {voice.gender && <span className="text-xs opacity-70">{voice.gender === "female" ? "F" : "M"}</span>}
      {voice.slots.length > 0 && <span className="rounded-full bg-success-soft px-1.5 text-[10px] font-medium text-success">{voice.slots[0]}</span>}
    </button>
  );
}

export default function ComparePanel({
  lang,
  info,
  voices,
  selected,
  setSelected,
  slots,
  onUse,
  serverOnline,
  loading,
}: {
  lang: Lang;
  info: LangInfo | undefined;
  loading?: boolean;
  voices: LibraryVoice[];
  selected: string[];
  setSelected: (keys: string[]) => void;
  slots: string[];
  onUse: (slot: string, take: Take) => void;
  serverOnline: boolean;
}) {
  const [text, setText] = useState(info?.lines[0]?.text ?? "");
  const [showSettings, setShowSettings] = useState(false);
  const [route, setRoute] = useState<"standard" | "native">("standard");
  const [speed, setSpeed] = useState(1);
  const [guidance, setGuidance] = useState<number | null>(null);
  const [steps, setSteps] = useState<number | null>(null);
  const [seed, setSeed] = useState<string>("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [playingAll, setPlayingAll] = useState<number | null>(null);
  const stopAll = useRef(false);
  const { dir, style } = langStyle(lang);

  // A new language starts with that language's first sample line and a clean result list.
  useEffect(() => {
    setText(info?.lines[0]?.text ?? "");
    setRuns([]);
    setErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, info?.id]);

  const byKey = useMemo(() => new Map(voices.map((v) => [voiceKey(v), v])), [voices]);
  const chosen = selected.map((k) => byKey.get(k)).filter(Boolean) as LibraryVoice[];
  const usable = (v: LibraryVoice) => v.engine === "edge" || serverOnline;

  const settings = (): TakeSettings => ({
    route,
    speed,
    ...(route === "native" && guidance !== null ? { guidance } : {}),
    ...(route === "native" && steps !== null ? { steps } : {}),
    ...(seed.trim() !== "" && Number.isFinite(Number(seed)) ? { seed: Math.max(0, Math.floor(Number(seed))) } : {}),
  });

  async function runOne(run: Run, patch: (r: Run) => void) {
    patch({ ...run, state: "making" });
    try {
      const take = await makeTake({ text, language: lang, voice: { engine: run.voice.engine, id: run.voice.id, name: run.voice.name }, settings: settings() });
      patch({ ...run, state: "done", take, error: undefined });
    } catch (e: any) {
      patch({ ...run, state: "error", error: e.message || "Failed" });
    }
  }

  async function generate() {
    if (!text.trim()) return setErr("Type or pick a line first.");
    if (!chosen.length) return setErr("Pick at least one voice.");
    setErr(null);
    stopAll.current = true;
    const list: Run[] = chosen.filter(usable).map((v) => ({ key: voiceKey(v), voice: v, state: "queued" }));
    if (list.length < chosen.length) setErr("VoiceStudio voices were skipped because the server is offline.");
    setRuns(list);
    setBusy(true);
    const patch = (r: Run) => setRuns((cur) => cur.map((x) => (x.key === r.key ? r : x)));
    for (const run of list) await runOne(run, patch); // one after another: the GPU is shared
    setBusy(false);
  }

  async function retry(run: Run) {
    setBusy(true);
    await runOne(run, (r) => setRuns((cur) => cur.map((x) => (x.key === r.key ? r : x))));
    setBusy(false);
  }

  async function playInOrder() {
    const done = runs.filter((r) => r.take).map((r) => r.take as Take);
    if (!done.length) return;
    stopAll.current = false;
    for (let i = 0; i < done.length; i++) {
      if (stopAll.current) break;
      setPlayingAll(i);
      const a = new Audio(takeAudioUrl(done[i].id));
      try {
        await playExclusive(a);
        await new Promise<void>((res) => {
          a.onended = () => res();
          a.onpause = () => res();
        });
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 350));
    }
    setPlayingAll(null);
  }

  function stopPlayAll() {
    stopAll.current = true;
    setPlayingAll(null);
  }

  const toggle = (k: string) => setSelected(selected.includes(k) ? selected.filter((x) => x !== k) : [...selected, k]);
  const doneCount = runs.filter((r) => r.state === "done").length;

  return (
    <div className="space-y-5">
      <Card title="1 · The line">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {info?.lines.map((l) => (
            <button key={l.id} type="button" onClick={() => setText(l.text)} className={`rounded-full border px-2.5 py-1 text-xs transition ${text === l.text ? "border-accent bg-accent-soft" : "border-border text-muted-foreground hover:border-accent/60 hover:text-foreground"}`}>
              {l.label}
            </button>
          ))}
        </div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          dir={dir}
          style={style}
          rows={3}
          maxLength={1500}
          aria-label={`The line to speak in ${LANG_NAME[lang]}`}
          className={`w-full rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 ${dir === "rtl" ? "text-right" : ""}`}
        />
        <p className="mt-1 text-xs text-muted-foreground">{text.trim().split(/\s+/).filter(Boolean).length} words · every selected voice says exactly this line</p>
      </Card>

      <Card
        title="2 · The voices"
        right={
          <button type="button" onClick={() => setShowSettings((s) => !s)} aria-expanded={showSettings} className="rounded-md border border-border px-2.5 py-1 text-xs hover:border-accent hover:text-accent">
            Settings {showSettings ? "▴" : "▾"}
          </button>
        }
      >
        {loading ? (
          <div className="flex gap-2" aria-label="Loading voices" role="status">
            {[0, 1, 2].map((i) => <span key={i} className="h-8 w-24 animate-pulse rounded-full bg-surface-muted" />)}
          </div>
        ) : voices.length === 0 ? (
          <p className="text-sm text-muted-foreground">No voices yet. Create one in Design, or add one from Catalog.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {voices.map((v) => (
              <VoiceChip key={voiceKey(v)} voice={v} on={selected.includes(voiceKey(v))} onClick={() => toggle(voiceKey(v))} />
            ))}
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <button type="button" className="text-accent hover:underline" onClick={() => setSelected(voices.filter(usable).map(voiceKey))}>Select all</button>
          <span className="text-border">·</span>
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setSelected([])}>Clear</button>
          <span className="ml-auto text-muted-foreground">{selected.length} selected</span>
        </div>

        {showSettings && (
          <div className="mt-4 grid gap-4 rounded-lg bg-surface-muted p-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 flex justify-between font-medium">Speed <span className="text-muted-foreground">{speed.toFixed(2)}×</span></span>
              <input type="range" min={0.7} max={1.4} step={0.05} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="w-full accent-[var(--accent)]" />
            </label>
            <label className="block text-sm sm:col-span-2">
              <span className="mb-1 block font-medium">VoiceStudio route</span>
              <select value={route} onChange={(e) => setRoute(e.target.value as "standard" | "native")} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-accent">
                <option value="standard">Standard (recommended): the route the videos use</option>
                <option value="native">Native (experimental): adds guidance, steps and seed</option>
              </select>
              <span className="mt-1 block text-xs text-muted-foreground">In a measured Hindi take the native route gave short, garbled speech, so compare its clarity chip against the standard route before trusting it.</span>
            </label>
            {route === "native" && (<>
            <label className="block text-sm">
              <span className="mb-1 flex justify-between font-medium">Guidance <span className="text-muted-foreground">{guidance === null ? "server default" : guidance.toFixed(1)}</span></span>
              <input type="range" min={0} max={6} step={0.5} value={guidance ?? 2} onChange={(e) => setGuidance(Number(e.target.value))} className="w-full accent-[var(--accent)]" />
              <span className="text-xs text-muted-foreground">Higher follows the voice description harder; try 2 to 4.</span>
            </label>
            <label className="block text-sm">
              <span className="mb-1 flex justify-between font-medium">Quality steps <span className="text-muted-foreground">{steps === null ? "server default" : steps}</span></span>
              <input type="range" min={8} max={48} step={4} value={steps ?? 16} onChange={(e) => setSteps(Number(e.target.value))} className="w-full accent-[var(--accent)]" />
              <span className="text-xs text-muted-foreground">More steps is slower and can sound cleaner.</span>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Seed</span>
              <div className="flex gap-2">
                <input value={seed} onChange={(e) => setSeed(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" placeholder="random" className="w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm outline-none focus:border-accent" />
                <button type="button" onClick={() => setSeed(String(Math.floor(Math.random() * 100000)))} className="rounded-lg border border-border px-2.5 text-sm hover:border-accent" aria-label="Pick a random seed">🎲</button>
              </div>
              <span className="text-xs text-muted-foreground">Same seed, same take.</span>
            </label></>)}
            <button type="button" onClick={() => { setSpeed(1); setGuidance(null); setSteps(null); setSeed(""); }} className="justify-self-start text-xs text-muted-foreground hover:text-foreground sm:col-span-2">Reset to defaults</button>
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={generate} disabled={busy || !chosen.length || !text.trim()}>
          {busy ? `Making ${doneCount + 1} of ${runs.length}…` : `Generate ${chosen.length || ""} ${chosen.length === 1 ? "take" : "takes"}`.replace("  ", " ")}
        </Button>
        {doneCount > 1 && (playingAll === null ? <Button variant="ghost" onClick={playInOrder}>▶ Play all in order</Button> : <Button variant="ghost" onClick={stopPlayAll}>■ Stop ({playingAll + 1}/{doneCount})</Button>)}
        <span className="text-xs text-muted-foreground">Tip: click a card, then press Space to play and 1–5 to rate.</span>
      </div>
      <ErrorNote error={err} />

      {runs.length > 0 && (
        <section aria-live="polite" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {runs.map((r) =>
            r.state === "done" && r.take ? (
              <TakeCard key={r.key} take={r.take} slots={slots} onUse={onUse} onChange={(t) => setRuns((cur) => cur.map((x) => (x.key === r.key ? { ...x, take: t } : x)))} onDeleted={() => setRuns((cur) => cur.filter((x) => x.key !== r.key))} />
            ) : (
              <TakePending key={r.key} voiceName={r.voice.name} state={r.state === "error" ? "error" : r.state === "making" ? "making" : "queued"} error={r.error} onRetry={() => retry(r)} />
            )
          )}
        </section>
      )}
    </div>
  );
}
