"use client";
import { useMemo, useState } from "react";
import { removeVoice, renameVoice, type LibraryVoice } from "@/lib/voices";
import { Badge, Card, ErrorNote, inputCls } from "@/components/ui";
import { voiceKey } from "./ComparePanel";

const BUILT_IN = new Set(["default", "demo0001"]);

export default function LibraryPanel({
  voices,
  serverError,
  selected,
  setSelected,
  reload,
  goTo,
  loading,
}: {
  loading?: boolean;
  voices: LibraryVoice[];
  serverError?: string;
  selected: string[];
  setSelected: (k: string[]) => void;
  reload: () => void;
  goTo: (section: string) => void;
}) {
  const [q, setQ] = useState("");
  const [engine, setEngine] = useState<"all" | "voicestudio" | "edge">("all");
  const [gender, setGender] = useState<"all" | "male" | "female">("all");
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const shown = useMemo(
    () =>
      voices.filter((v) => {
        if (engine !== "all" && v.engine !== engine) return false;
        const g = v.gender ?? (/female/.test(v.instruct ?? "") ? "female" : /male/.test(v.instruct ?? "") ? "male" : undefined);
        if (gender !== "all" && g !== gender) return false;
        const hay = `${v.name} ${v.instruct ?? ""} ${v.id}`.toLowerCase();
        return !q.trim() || hay.includes(q.trim().toLowerCase());
      }),
    [voices, q, engine, gender]
  );

  async function save(v: LibraryVoice) {
    try {
      await renameVoice(v.id, { name: name.trim() });
      setEditing(null);
      reload();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function del(v: LibraryVoice) {
    try {
      await removeVoice(v.id);
      setConfirm(null);
      setSelected(selected.filter((k) => k !== voiceKey(v)));
      reload();
    } catch (e: any) {
      setErr(e.message);
      setConfirm(null);
    }
  }

  const seg = (on: boolean) => `rounded-md px-2.5 py-1 text-xs font-medium transition ${on ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground"}`;

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search voices…" aria-label="Search voices" className={`${inputCls} sm:max-w-xs`} />
          <div className="flex rounded-lg border border-border bg-background p-0.5" role="group" aria-label="Engine">
            {(["all", "voicestudio", "edge"] as const).map((e) => (
              <button key={e} type="button" onClick={() => setEngine(e)} className={seg(engine === e)}>{e === "all" ? "All" : e === "voicestudio" ? "VoiceStudio" : "Microsoft"}</button>
            ))}
          </div>
          <div className="flex rounded-lg border border-border bg-background p-0.5" role="group" aria-label="Gender">
            {(["all", "female", "male"] as const).map((e) => (
              <button key={e} type="button" onClick={() => setGender(e)} className={seg(gender === e)}>{e === "all" ? "Any" : e === "female" ? "Female" : "Male"}</button>
            ))}
          </div>
          <span className="ml-auto text-xs text-muted-foreground">{shown.length} of {voices.length}</span>
        </div>
      </Card>
      {serverError && <ErrorNote error={`VoiceStudio voices could not be loaded: ${serverError}`} />}
      <ErrorNote error={err} />
      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label="Loading voices">
          {[0, 1, 2].map((i) => <div key={i} className="h-36 animate-pulse rounded-xl border border-border bg-surface-muted" />)}
        </div>
      ) : shown.length === 0 ? (
        <Card><p className="text-sm text-muted-foreground">No voices match. <button type="button" className="text-accent hover:underline" onClick={() => goTo("design")}>Design a new voice</button> or <button type="button" className="text-accent hover:underline" onClick={() => goTo("catalog")}>browse the catalog</button>.</p></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((v) => {
            const k = voiceKey(v);
            const on = selected.includes(k);
            const own = v.engine === "voicestudio" && !BUILT_IN.has(v.id);
            return (
              <article key={k} className={`rounded-xl border bg-surface p-4 shadow-card transition ${on ? "border-accent" : "border-border"}`}>
                <header className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {editing === k ? (
                      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void save(v); if (e.key === "Escape") setEditing(null); }} className={`${inputCls} py-1`} aria-label="Voice name" />
                    ) : (
                      <h3 className="flex items-center gap-2 truncate text-sm font-semibold">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${v.engine === "voicestudio" ? "bg-accent" : "bg-muted-foreground"}`} aria-hidden="true" />
                        {v.name}
                      </h3>
                    )}
                    <p className="mt-0.5 text-xs text-muted-foreground">{v.engine === "voicestudio" ? "VoiceStudio" : "Microsoft"}{v.kind ? ` · ${v.kind}` : ""}{v.language && v.language !== "Auto" ? ` · ${v.language}` : ""}</p>
                  </div>
                  {v.slots.length > 0 && <div className="flex flex-wrap justify-end gap-1">{v.slots.map((s) => <Badge key={s} tone="ok">{s}</Badge>)}</div>}
                </header>
                {(v.instruct || v.gender) && <p className="mt-2 text-xs text-muted-foreground">{v.instruct || v.gender}</p>}
                <footer className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs">
                  <button type="button" onClick={() => setSelected(on ? selected.filter((x) => x !== k) : [...selected, k])} className={`rounded-md border px-2.5 py-1 font-medium transition ${on ? "border-accent bg-accent-soft" : "border-border hover:border-accent hover:text-accent"}`}>
                    {on ? "✓ In compare" : "+ Compare"}
                  </button>
                  {own && editing !== k && <button type="button" onClick={() => { setEditing(k); setName(v.name); }} className="text-muted-foreground hover:text-foreground">Rename</button>}
                  {editing === k && (<><button type="button" onClick={() => save(v)} className="font-medium text-accent">Save</button><button type="button" onClick={() => setEditing(null)} className="text-muted-foreground">Cancel</button></>)}
                  {own && (confirm === k ? (
                    <span className="ml-auto flex gap-2"><button type="button" onClick={() => del(v)} className="rounded bg-danger-soft px-2 py-0.5 font-medium text-danger">Delete voice</button><button type="button" onClick={() => setConfirm(null)} className="text-muted-foreground">Keep</button></span>
                  ) : (
                    <button type="button" onClick={() => setConfirm(k)} className="ml-auto text-muted-foreground hover:text-danger">Delete</button>
                  ))}
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
