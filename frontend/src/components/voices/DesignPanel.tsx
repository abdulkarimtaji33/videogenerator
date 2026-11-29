"use client";
import { useEffect, useState } from "react";
import { createDesign, previewDesign, LANG_NAME, langStyle, type DescribeResult, type Lang, type LangInfo, type LibraryVoice } from "@/lib/voices";
import { Badge, Button, Card, ErrorNote, Field, inputCls } from "@/components/ui";

const PRESETS = [
  "young adult female, high pitch",
  "middle-aged female, moderate pitch, calm",
  "elderly female, low pitch",
  "young adult male, moderate pitch",
  "middle-aged male, low pitch, deep",
  "elderly male, low pitch",
  "teenager female, high pitch",
  "teenager male, moderate pitch",
];

export default function DesignPanel({ lang, info, online, onCreated }: { lang: Lang; info: LangInfo | undefined; online: boolean; onCreated: (v: LibraryVoice[]) => void }) {
  const [description, setDescription] = useState(PRESETS[0]);
  const [name, setName] = useState("");
  const [seed, setSeed] = useState("42");
  const [refText, setRefText] = useState(info?.referenceSentence ?? "");
  const [parsed, setParsed] = useState<DescribeResult | null>(null);
  const [parsing, setParsing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { dir, style } = langStyle(lang);

  // The reference sentence is spoken in the voice's own language, so it follows the language switch.
  useEffect(() => setRefText(info?.referenceSentence ?? ""), [lang, info?.referenceSentence]);

  // Live reading of the description (what the server understood and what it ignored), after a short pause in typing.
  useEffect(() => {
    if (!online || description.trim().length < 2) {
      setParsed(null);
      return;
    }
    setParsing(true);
    const t = setTimeout(async () => {
      try {
        setParsed(await previewDesign(description));
        setErr(null);
      } catch (e: any) {
        setParsed(null);
        setErr(e.message);
      } finally {
        setParsing(false);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [description, online]);

  async function create(count: 1 | 4) {
    if (!online) return setErr("VoiceStudio is offline, so a voice cannot be created now.");
    const base = name.trim() || `${LANG_NAME[lang]} voice`;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const made: LibraryVoice[] = [];
      const first = Number(seed) || 42;
      for (let i = 0; i < count; i++) {
        const s = count === 1 ? first : first + i * 1111;
        const r = await createDesign({ name: count === 1 ? base : `${base} s${s}`, description, language: lang, seed: s, referenceText: refText.trim() || undefined });
        made.push({ ...r.profile, engine: "voicestudio", slots: [] });
      }
      onCreated(made);
      setMsg(count === 1 ? `Created “${made[0].name}”. It is selected in Compare.` : `Created ${made.length} variants with different seeds. They are selected in Compare: listen and delete the ones you don't want in Library.`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <Card title={`Design a ${LANG_NAME[lang]} voice`}>
        <div className="space-y-4">
          <Field label="Describe the voice" hint="Gender, age, pitch, style and accent words are understood. Other words are ignored.">
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={300} className={inputCls} />
          </Field>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button key={p} type="button" onClick={() => setDescription(p)} className={`rounded-full border px-2.5 py-1 text-xs transition ${description === p ? "border-accent bg-accent-soft" : "border-border text-muted-foreground hover:border-accent/60 hover:text-foreground"}`}>{p}</button>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} placeholder={`${LANG_NAME[lang]} voice`} maxLength={60} className={inputCls} /></Field>
            <Field label="Seed" hint="The seed fixes the voice: the same description and seed always give the same voice.">
              <div className="flex gap-2">
                <input value={seed} onChange={(e) => setSeed(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" className={inputCls} />
                <button type="button" onClick={() => setSeed(String(Math.floor(Math.random() * 100000)))} className="rounded-lg border border-border px-3 hover:border-accent" aria-label="Random seed">🎲</button>
              </div>
            </Field>
          </div>
          <Field label={`Reference sentence (${LANG_NAME[lang]})`} hint="The new voice speaks this once as its sample. It is in the voice's own language on purpose: an English sample can make a Hindi voice sound foreign.">
            <textarea value={refText} onChange={(e) => setRefText(e.target.value)} rows={2} dir={dir} style={style} maxLength={300} className={`${inputCls} ${dir === "rtl" ? "text-right" : ""}`} />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => create(1)} disabled={busy || !online}>{busy ? "Creating…" : "Create voice"}</Button>
            <Button variant="ghost" onClick={() => create(4)} disabled={busy || !online}>Try 4 seeds</Button>
            {!online && <span className="text-xs text-danger">Server offline</span>}
          </div>
          <ErrorNote error={err} />
          {msg && <p className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{msg}</p>}
        </div>
      </Card>

      <Card title="What the server understood" right={parsing ? <span className="text-xs text-muted-foreground">Reading…</span> : undefined}>
        {!online ? (
          <p className="text-sm text-muted-foreground">Connect the VoiceStudio server to see how a description is read.</p>
        ) : !parsed ? (
          <p className="text-sm text-muted-foreground">Type a description to see it.</p>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(parsed.attrs).filter(([, v]) => v && v !== "Auto").map(([k, v]) => (
                <Badge key={k} tone="ok">{k}: {v}</Badge>
              ))}
              {Object.values(parsed.attrs).every((v) => !v || v === "Auto") && <Badge tone="warn">Nothing recognised</Badge>}
            </div>
            {parsed.unmatched.length > 0 && (
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-accent">Ignored:</span> {parsed.unmatched.join(", ")}
              </p>
            )}
            <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-muted-foreground"><span className="font-medium text-foreground">Sent as:</span> {parsed.instruct || "—"}</p>
          </div>
        )}
      </Card>
    </div>
  );
}
