"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { LANG_NAME, langStyle, rateTake, removeTake, takeAudioUrl, type Take } from "@/lib/voices";
import { fmtSeconds, playExclusive } from "./audio";
import Waveform from "./Waveform";

const ENGINE_DOT: Record<string, string> = { voicestudio: "bg-accent", edge: "bg-muted-foreground" };
const ENGINE_LABEL: Record<string, string> = { voicestudio: "VoiceStudio", edge: "Microsoft" };
const TIMINGS_NOTE: Record<Take["timingsFrom"], string> = { recognized: "word timings: speech recognition", edge: "word timings: Microsoft", none: "no word timings (estimated)" };

/** Clarity: how many of the written words the speech recogniser heard back. It says nothing about whether a voice sounds native. */
export function ClarityChip({ take }: { take: Take }) {
  if (take.engine !== "voicestudio") return null;
  if (take.match === null || take.match === undefined) return <span className="rounded-full bg-surface-muted px-2 py-0.5" title="The speech recogniser was not available, so clarity was not measured">clarity not checked</span>;
  const pct = Math.round(take.match * 100);
  const tone = take.match >= 0.8 ? "bg-success-soft text-success" : take.match >= 0.5 ? "bg-accent-soft text-accent" : "bg-danger-soft text-danger";
  const label = take.match >= 0.8 ? "clear" : take.match >= 0.5 ? "partly clear" : "garbled?";
  return (
    <span className={`rounded-full px-2 py-0.5 font-medium ${tone}`} title={`A speech recogniser heard ${pct}% of the written words back. This measures clarity, not whether the voice sounds native: only a speaker of the language can judge that.`}>
      {label} {pct}%
    </span>
  );
}

export function Stars({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? "s" : ""}`}
          onClick={() => onChange(value === n ? null : n)}
          className="rounded p-0.5 text-lg leading-none outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          <span className={value !== null && n <= value ? "text-accent" : "text-border"}>★</span>
        </button>
      ))}
    </div>
  );
}

export function TakePending({ voiceName, state, error, onRetry }: { voiceName: string; state: "queued" | "making" | "error"; error?: string; onRetry?: () => void }) {
  return (
    <div className={`rounded-xl border p-4 shadow-card ${state === "error" ? "border-danger/40 bg-danger-soft" : "border-border bg-surface"}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{voiceName}</span>
        <span className={`text-xs ${state === "error" ? "text-danger" : "text-muted-foreground"}`}>{state === "queued" ? "Waiting…" : state === "making" ? "Making the voice…" : "Failed"}</span>
      </div>
      {state === "error" ? (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-danger">{error}</p>
          {onRetry && (
            <button type="button" onClick={onRetry} className="rounded-md border border-danger/40 px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger/10">
              Try again
            </button>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-2" aria-hidden="true">
          <div className="h-14 animate-pulse rounded-md bg-surface-muted" />
          <div className="h-3 w-2/3 animate-pulse rounded bg-surface-muted" />
        </div>
      )}
    </div>
  );
}

export default function TakeCard({
  take,
  slots,
  onChange,
  onDeleted,
  onUse,
  autoPlay,
  compact,
}: {
  take: Take;
  slots?: string[];
  onChange?: (t: Take) => void;
  onDeleted?: (id: string) => void;
  onUse?: (slot: string, take: Take) => void;
  autoPlay?: boolean;
  compact?: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [rate, setRate] = useState(1);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const url = takeAudioUrl(take.id);
  const { dir, style } = langStyle(take.language);

  // Smooth word highlighting: read the playback time every frame while playing.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (audioRef.current) setTime(audioRef.current.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const toggle = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) void playExclusive(a).catch(() => setErr("The browser blocked playback. Click play again."));
    else a.pause();
  }, []);

  useEffect(() => {
    if (autoPlay) toggle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const duration = take.seconds || audioRef.current?.duration || 1;
  const progress = Math.min(1, time / duration);
  const activeWord = take.words.length ? take.words.findLastIndex((w) => w.start <= time + 0.02) : -1;

  async function rate_(v: number | null) {
    setErr(null);
    try {
      onChange?.(await rateTake(take.id, { rating: v }));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function del() {
    try {
      await removeTake(take.id);
      onDeleted?.(take.id);
    } catch (e: any) {
      setErr(e.message);
      setConfirm(false);
    }
  }

  return (
    <article
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === "BUTTON" || (e.target as HTMLElement).tagName === "SELECT") return;
        if (e.key === " ") {
          e.preventDefault();
          toggle();
        } else if (/^[1-5]$/.test(e.key)) void rate_(Number(e.key));
      }}
      className="group rounded-xl border border-border bg-surface p-4 shadow-card outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-accent/40 hover:shadow-raised"
    >
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setTime(0);
        }}
        onTimeUpdate={(e) => !playing && setTime((e.target as HTMLAudioElement).currentTime)}
      />
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 shrink-0 rounded-full ${ENGINE_DOT[take.engine]}`} aria-hidden="true" />
            <h3 className="truncate text-sm font-semibold">{take.voiceName}</h3>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {ENGINE_LABEL[take.engine]} · {LANG_NAME[take.language]}
          </p>
        </div>
        <Stars value={take.rating} onChange={rate_} />
      </header>

      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "Pause" : "Play"}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-card transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          {playing ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <Waveform
            url={url}
            progress={progress}
            label={`Playback position of ${take.voiceName}`}
            onSeek={(f) => {
              if (audioRef.current) {
                audioRef.current.currentTime = f * duration;
                setTime(f * duration);
              }
            }}
          />
        </div>
      </div>

      <p dir={dir} style={style} className={`mt-3 ${compact ? "text-sm" : "text-base"} leading-relaxed ${dir === "rtl" ? "text-right" : ""}`}>
        {take.words.length ? (
          take.words.map((w, i) => (
            <span
              key={i}
              onClick={() => {
                if (audioRef.current) {
                  audioRef.current.currentTime = w.start;
                  setTime(w.start);
                }
              }}
              className={`cursor-pointer rounded px-0.5 transition-colors ${i === activeWord ? "bg-accent text-accent-foreground" : i < activeWord ? "text-foreground" : "text-muted-foreground"}`}
            >
              {w.word}{" "}
            </span>
          ))
        ) : (
          <span className="text-foreground">{take.text}</span>
        )}
      </p>

      <footer className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <span title={TIMINGS_NOTE[take.timingsFrom]}>{fmtSeconds(take.seconds)}</span>
        <span title="How long the voice took to make">made in {(take.madeMs / 1000).toFixed(1)} s</span>
        {take.settings.seed !== undefined && take.settings.seed !== null && <span title="The same seed gives the same voice">seed {take.settings.seed}</span>}
        {take.timingsFrom === "none" && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-accent">no word timings</span>}
        <ClarityChip take={take} />
        {take.settings.route === "native" && <span className="rounded-full bg-surface-muted px-2 py-0.5" title="The experimental native route">native</span>}
        <label className="ml-auto flex items-center gap-1">
          <span className="sr-only">Playback speed</span>
          <select
            value={rate}
            onChange={(e) => {
              const r = Number(e.target.value);
              setRate(r);
              if (audioRef.current) audioRef.current.playbackRate = r;
            }}
            className="rounded border border-border bg-background px-1 py-0.5 text-xs outline-none focus:border-accent"
          >
            {[0.75, 1, 1.25, 1.5].map((r) => (
              <option key={r} value={r}>
                {r}×
              </option>
            ))}
          </select>
        </label>
        {slots && onUse && (
          <label className="flex items-center gap-1">
            <span className="sr-only">Use this voice as</span>
            <select
              value=""
              onChange={(e) => e.target.value && onUse(e.target.value, take)}
              className="rounded border border-border bg-background px-1 py-0.5 text-xs outline-none focus:border-accent"
            >
              <option value="">Use as…</option>
              {slots.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        {confirm ? (
          <span className="flex items-center gap-1.5">
            <button type="button" onClick={del} className="rounded bg-danger-soft px-2 py-0.5 font-medium text-danger">
              Delete
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="rounded px-1 hover:text-foreground">
              Keep
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirm(true)} className="rounded px-1 opacity-0 transition hover:text-danger focus:opacity-100 group-hover:opacity-100" aria-label="Delete this take">
            Delete
          </button>
        )}
      </footer>
      {err && <p className="mt-2 text-xs text-danger">{err}</p>}
    </article>
  );
}
