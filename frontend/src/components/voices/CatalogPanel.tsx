"use client";
import { useEffect, useState } from "react";
import { catalogPreviewUrl, fetchCatalog, fetchCatalogCategories, useCatalogVoice, LANG_NAME, type CatalogItem, type Lang } from "@/lib/voices";
import { Badge, Card, ErrorNote, inputCls } from "@/components/ui";
import { playExclusive } from "./audio";

// The server names languages in full ("Hindi"), not with codes.
const SERVER_LANG: Record<Lang, string> = { hi: "Hindi", ur: "Urdu", en: "English" };
const PAGE = 24;

export default function CatalogPanel({ lang, online, onAdded }: { lang: Lang; online: boolean; onAdded: () => void }) {
  const [q, setQ] = useState("");
  const [language, setLanguage] = useState(SERVER_LANG[lang]);
  const [gender, setGender] = useState("");
  const [age, setAge] = useState("");
  const [useCase, setUseCase] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ total: number; items: CatalogItem[] } | null>(null);
  const [cats, setCats] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [playing, setPlaying] = useState<string | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);

  useEffect(() => setLanguage(SERVER_LANG[lang]), [lang]);
  useEffect(() => setOffset(0), [q, language, gender, age, useCase]);

  useEffect(() => {
    if (!online) return;
    fetchCatalogCategories().then(setCats).catch(() => undefined);
  }, [online]);

  useEffect(() => {
    if (!online) return;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        setData(await fetchCatalog({ q, lang: language, gender, age, use_case: useCase, limit: String(PAGE), offset: String(offset) }));
        setErr(null);
      } catch (e: any) {
        setErr(e.message);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [online, q, language, gender, age, useCase, offset]);

  async function preview(id: string) {
    setPreviewErr(null);
    setPlaying(id);
    const a = new Audio(catalogPreviewUrl(id));
    a.onended = () => setPlaying(null);
    a.onerror = () => {
      setPlaying(null);
      setPreviewErr("This voice has no preview yet. Add it and use Compare to hear it.");
    };
    try {
      await playExclusive(a);
    } catch {
      setPlaying(null);
    }
  }

  async function add(item: CatalogItem) {
    setAdding(item.id);
    try {
      await useCatalogVoice(item.id);
      setAdded((s) => new Set(s).add(item.id));
      onAdded();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setAdding(null);
    }
  }

  if (!online) return <Card><p className="text-sm text-muted-foreground">The catalog lives on the VoiceStudio server. It is offline right now.</p></Card>;

  const total = data?.total ?? 0;
  const sel = `${inputCls} w-auto`;
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or style…" aria-label="Search the catalog" className={`${inputCls} sm:max-w-xs`} />
          <select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language" className={sel}>
            <option value="">Any language</option>
            {(["hi", "ur", "en"] as Lang[]).map((l) => <option key={l} value={SERVER_LANG[l]}>{LANG_NAME[l]}</option>)}
          </select>
          <select value={gender} onChange={(e) => setGender(e.target.value)} aria-label="Gender" className={sel}>
            <option value="">Any gender</option><option value="female">Female</option><option value="male">Male</option>
          </select>
          <select value={age} onChange={(e) => setAge(e.target.value)} aria-label="Age" className={sel}>
            <option value="">Any age</option>
            {["child", "teenager", "young adult", "middle-aged", "elderly"].map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={useCase} onChange={(e) => setUseCase(e.target.value)} aria-label="Use" className={sel}>
            <option value="">Any use</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <span className="ml-auto text-xs text-muted-foreground">{loading ? "Loading…" : `${total} voices`}</span>
        </div>
      </Card>
      <ErrorNote error={err ?? previewErr} />
      {data && data.items.length === 0 && !loading && (
        <Card><p className="text-sm text-muted-foreground">No catalog voices match. Most of the catalog is English; try “Any language”, or search a word like “hindi”.</p></Card>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {(data?.items ?? []).map((it: any) => (
          <article key={it.id} className="flex flex-col rounded-xl border border-border bg-surface p-4 shadow-card">
            <header className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-semibold">{it.name}</h3>
              {it.language && <Badge>{it.language}</Badge>}
            </header>
            <p className="mt-1 text-xs text-muted-foreground">{it.instruct}</p>
            {it.sample_script && <p className="mt-2 line-clamp-2 text-xs italic text-muted-foreground">“{it.sample_script}”</p>}
            <footer className="mt-auto flex items-center gap-2 pt-3 text-xs">
              <button type="button" onClick={() => preview(it.id)} className="rounded-md border border-border px-2.5 py-1 font-medium hover:border-accent hover:text-accent">{playing === it.id ? "Playing…" : "▶ Preview"}</button>
              <button type="button" disabled={adding === it.id || added.has(it.id)} onClick={() => add(it)} className="rounded-md bg-accent px-2.5 py-1 font-medium text-accent-foreground disabled:opacity-60">
                {added.has(it.id) ? "✓ Added" : adding === it.id ? "Adding…" : "Add to my voices"}
              </button>
            </footer>
          </article>
        ))}
      </div>
      {total > PAGE && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} className="rounded-md border border-border px-3 py-1 disabled:opacity-40">← Previous</button>
          <span className="text-muted-foreground">{offset + 1}–{Math.min(total, offset + PAGE)} of {total}</span>
          <button type="button" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)} className="rounded-md border border-border px-3 py-1 disabled:opacity-40">Next →</button>
        </div>
      )}
    </div>
  );
}
