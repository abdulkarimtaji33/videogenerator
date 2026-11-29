"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchLanguages, fetchLibrary, fetchVoiceLabStatus, saveCast, LANG_NATIVE, LANG_NAME, langStyle, type Lang, type LibraryVoice, type Take } from "@/lib/voices";
import { useLoad } from "@/components/ui";
import CastPanel from "@/components/voices/CastPanel";
import CatalogPanel from "@/components/voices/CatalogPanel";
import ClonePanel from "@/components/voices/ClonePanel";
import ComparePanel, { voiceKey } from "@/components/voices/ComparePanel";
import DesignPanel from "@/components/voices/DesignPanel";
import HistoryPanel from "@/components/voices/HistoryPanel";
import LibraryPanel from "@/components/voices/LibraryPanel";

type Section = "compare" | "library" | "design" | "catalog" | "clone" | "cast" | "history";

const SECTIONS: { id: Section; label: string; hint: string; icon: string }[] = [
  { id: "compare", label: "Compare", hint: "Hear voices side by side", icon: "M4 6h16M4 12h10M4 18h16" },
  { id: "library", label: "Library", hint: "Your voices", icon: "M4 5h4v14H4zM10 5h4v14h-4zM16 7l4 1-3 11-4-1z" },
  { id: "design", label: "Design", hint: "Make a voice from a description", icon: "M12 3l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z" },
  { id: "catalog", label: "Catalog", hint: "Ready-made voices", icon: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" },
  { id: "clone", label: "Clone", hint: "From a recording", icon: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4" },
  { id: "cast", label: "Cast", hint: "Who speaks in videos", icon: "M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 20a6 6 0 0 1 12 0M17 9a2.5 2.5 0 1 0 0-5M16 14a5 5 0 0 1 6 5" },
  { id: "history", label: "History", hint: "Past takes and ratings", icon: "M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7M3 4v4h4" },
];

const Icon = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

export default function VoicesPage() {
  const [lang, setLang] = useState<Lang>("hi");
  const [section, setSection] = useState<Section>("compare");
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<Record<Lang, string[]>>({ hi: [], ur: [], en: [] });
  // The library is tagged with the language it was loaded for, so a language switch never reuses the previous language's voices.
  const [libRaw, setLib] = useState<{ lang: Lang; voices: LibraryVoice[]; serverError?: string } | null>(null);
  const lib = libRaw && libRaw.lang === lang ? libRaw : null;
  const [toast, setToast] = useState<string | null>(null);
  const status = useLoad(() => fetchVoiceLabStatus(), 20000);
  const langs = useLoad(() => fetchLanguages());

  // deep link: /voices#design
  useEffect(() => {
    const h = window.location.hash.replace("#", "") as Section;
    if (SECTIONS.some((s) => s.id === h)) setSection(h);
  }, []);
  const go = useCallback((s: string) => {
    setSection(s as Section);
    window.history.replaceState(null, "", `#${s}`);
  }, []);

  const online = !!status.data?.online;
  const info = langs.data?.languages.find((l) => l.id === lang);
  const slots = langs.data?.slots ?? ["narrator", "male-0", "male-1", "female-0", "female-1"];

  useEffect(() => {
    let dead = false;
    fetchLibrary(lang)
      .then((r) => !dead && setLib({ lang, ...r }))
      .catch((e) => !dead && setLib({ lang, voices: [], serverError: e.message }));
    return () => {
      dead = true;
    };
  }, [lang, version, online]);

  const voices = lib?.voices ?? [];
  // First visit to a language: start with the voices already in the cast, else the first two.
  useEffect(() => {
    if (!lib || selected[lang].length) return;
    const cast = voices.filter((v) => v.slots.length);
    const pick = (cast.length ? cast : voices.filter((v) => v.engine === "edge" || online)).slice(0, 3).map(voiceKey);
    if (pick.length) setSelected((s) => ({ ...s, [lang]: pick }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lib, lang]);

  const setSel = (keys: string[]) => setSelected((s) => ({ ...s, [lang]: keys }));
  const bump = () => setVersion((v) => v + 1);
  const say = (m: string) => {
    setToast(m);
    setTimeout(() => setToast((t) => (t === m ? null : t)), 4000);
  };

  async function useAs(slot: string, take: Take) {
    try {
      await saveCast(take.language, { [slot]: take.voiceId });
      say(`${take.voiceName} is now the ${LANG_NAME[take.language]} ${slot}.`);
      bump();
    } catch (e: any) {
      say(e.message);
    }
  }

  function created(made: LibraryVoice[]) {
    setSel([...new Set([...selected[lang], ...made.map(voiceKey)])]);
    bump();
  }

  const current = SECTIONS.find((s) => s.id === section)!;
  const { dir } = langStyle(lang);
  const st = status.data;

  const statusCard = useMemo(
    () => (
      <div className={`rounded-xl border p-3.5 text-sm ${status.loading || online ? "border-border bg-surface" : "border-danger/30 bg-danger-soft"}`}>
        <div className="flex items-center gap-2 font-medium">
          <span className={`h-2.5 w-2.5 rounded-full ${status.loading ? "animate-pulse bg-muted-foreground" : online ? "bg-success" : "bg-danger"}`} aria-hidden="true" />
          {status.loading ? "Checking the voice server…" : online ? "VoiceStudio online" : st?.configured ? "VoiceStudio offline" : "VoiceStudio not set up"}
        </div>
        {status.loading ? (
          <p className="mt-1.5 text-xs text-muted-foreground">Microsoft voices are ready now.</p>
        ) : online ? (
          <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
            {st?.device && <span className="rounded-full bg-surface-muted px-2 py-0.5">{st.device}</span>}
            {st?.models && <span className={`rounded-full px-2 py-0.5 ${st.models.omnivoice ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}>voice model {st.models.omnivoice ? "✓" : "missing"}</span>}
            {st?.models && <span className={`rounded-full px-2 py-0.5 ${st.models.asr ? "bg-success-soft text-success" : "bg-accent-soft text-accent"}`}>timings {st.models.asr ? "✓" : "estimated"}</span>}
          </div>
        ) : (
          <p className="mt-1.5 text-xs text-muted-foreground">
            {st?.configured ? "The Colab server is not answering. Microsoft voices still work." : "Only Microsoft voices are available."} Start it with the script in <code className="rounded bg-surface-muted px-1">kaggle/voicestudio-server.sh</code>, then update the address in{" "}
            <Link href="/settings" className="text-accent hover:underline">Settings</Link>.
          </p>
        )}
      </div>
    ),
    [online, status.loading, st]
  );

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-[family-name:var(--font-display)] text-2xl font-semibold tracking-tight">Voices</h1>
          <p className="mt-1 text-sm text-muted-foreground">Try every voice in Hindi, Urdu and English, compare them side by side, and choose who speaks in your videos.</p>
        </div>
        <div className="flex rounded-xl border border-border bg-surface p-1 shadow-card" role="tablist" aria-label="Language">
          {(["hi", "ur", "en"] as Lang[]).map((l) => (
            <button key={l} type="button" role="tab" aria-selected={lang === l} onClick={() => setLang(l)} className={`rounded-lg px-4 py-1.5 text-sm font-medium transition ${lang === l ? "bg-accent text-accent-foreground shadow-card" : "text-muted-foreground hover:text-foreground"}`}>
              {LANG_NATIVE[l]}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[250px_minmax(0,1fr)]">
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-24 lg:self-start">
          {statusCard}
          <nav aria-label="Voices sections" className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 lg:flex-col lg:overflow-visible lg:pb-0">
            {SECTIONS.map((s) => {
              const on = section === s.id;
              return (
                <button key={s.id} type="button" onClick={() => go(s.id)} aria-current={on ? "page" : undefined} className={`group flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition lg:w-full ${on ? "bg-accent-soft font-medium text-foreground" : "text-muted-foreground hover:bg-surface-muted hover:text-foreground"}`}>
                  <span className={on ? "text-accent" : ""}><Icon d={s.icon} /></span>
                  <span className="min-w-0">
                    <span className="block">{s.label}</span>
                    <span className="hidden text-[11px] font-normal text-muted-foreground lg:block">{s.hint}</span>
                  </span>
                  {s.id === "compare" && selected[lang].length > 0 && <span className="ml-auto hidden rounded-full bg-surface-muted px-1.5 text-[11px] lg:block">{selected[lang].length}</span>}
                  {s.id === "library" && voices.length > 0 && <span className="ml-auto hidden rounded-full bg-surface-muted px-1.5 text-[11px] lg:block">{voices.length}</span>}
                </button>
              );
            })}
          </nav>
        </aside>

        <section aria-labelledby="section-title" className="min-w-0">
          <h2 id="section-title" className="sr-only">{current.label}</h2>
          {section === "compare" && <ComparePanel lang={lang} info={info} loading={!lib || !langs.data} voices={voices} selected={selected[lang]} setSelected={setSel} slots={slots} onUse={useAs} serverOnline={online} />}
          {section === "library" && <LibraryPanel loading={!lib} voices={voices} serverError={lib?.serverError} selected={selected[lang]} setSelected={setSel} reload={bump} goTo={go} />}
          {section === "design" && <DesignPanel lang={lang} info={info} online={online} onCreated={(m) => { created(m); go("compare"); }} />}
          {section === "catalog" && <CatalogPanel lang={lang} online={online} onAdded={bump} />}
          {section === "clone" && <ClonePanel lang={lang} online={online} onCreated={(v) => { created([v]); go("compare"); }} />}
          {section === "cast" && <CastPanel lang={lang} info={info} voices={voices} slots={slots} online={online} version={version} />}
          {section === "history" && <HistoryPanel lang={lang} slots={slots} onUse={useAs} version={version} />}
        </section>
      </div>

      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex justify-center px-4">
        {toast && <div dir={dir} className="pointer-events-auto rounded-full bg-foreground px-4 py-2 text-sm text-background shadow-raised">{toast}</div>}
      </div>
    </main>
  );
}
