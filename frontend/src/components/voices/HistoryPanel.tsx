"use client";
import { useEffect, useMemo, useState } from "react";
import { fetchTakes, LANG_NAME, type Lang, type Take } from "@/lib/voices";
import { Card, ErrorNote } from "@/components/ui";
import TakeCard from "./TakeCard";

export default function HistoryPanel({ lang, slots, onUse, version }: { lang: Lang; slots: string[]; onUse: (slot: string, take: Take) => void; version: number }) {
  const [takes, setTakes] = useState<Take[] | null>(null);
  const [all, setAll] = useState(false);
  const [minRating, setMinRating] = useState(0);
  const [voice, setVoice] = useState("");
  const [sort, setSort] = useState<"new" | "rating">("new");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let dead = false;
    fetchTakes({ lang: all ? undefined : lang, minRating: minRating || undefined })
      .then((r) => !dead && setTakes(r.takes))
      .catch((e) => !dead && setErr(e.message));
    return () => {
      dead = true;
    };
  }, [lang, all, minRating, version]);

  const voices = useMemo(() => [...new Map((takes ?? []).map((t) => [t.voiceId, t.voiceName])).entries()], [takes]);
  const shown = useMemo(() => {
    const list = (takes ?? []).filter((t) => !voice || t.voiceId === voice);
    return sort === "rating" ? [...list].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.createdAt.localeCompare(a.createdAt)) : list;
  }, [takes, voice, sort]);

  const sel = "rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-accent";
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" /> All languages</label>
          <select value={minRating} onChange={(e) => setMinRating(Number(e.target.value))} aria-label="Minimum rating" className={sel}>
            <option value={0}>Any rating</option>
            {[3, 4, 5].map((n) => <option key={n} value={n}>{n}★ and up</option>)}
          </select>
          <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voice" className={sel}>
            <option value="">Every voice</option>
            {voices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as "new" | "rating")} aria-label="Sort" className={sel}>
            <option value="new">Newest first</option>
            <option value="rating">Best rated first</option>
          </select>
          <span className="ml-auto text-xs text-muted-foreground">{takes ? `${shown.length} takes` : "Loading…"}</span>
        </div>
      </Card>
      <ErrorNote error={err} />
      {takes && shown.length === 0 ? (
        <Card><p className="text-sm text-muted-foreground">No {all ? "" : `${LANG_NAME[lang]} `}takes yet. Make some in Compare and rate the good ones: they stay here.</p></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((t) => (
            <TakeCard key={t.id} take={t} slots={slots} onUse={onUse} compact onChange={(n) => setTakes((cur) => (cur ?? []).map((x) => (x.id === n.id ? n : x)))} onDeleted={(id) => setTakes((cur) => (cur ?? []).filter((x) => x.id !== id))} />
          ))}
        </div>
      )}
    </div>
  );
}
