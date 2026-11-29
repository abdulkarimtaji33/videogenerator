"use client";

import { useState } from "react";
import type { ProgressState, ProgressStep } from "@/types";

/** "about 6 min left" / "about 40 s left"; null when there is no estimate. */
export function etaText(sec: number | null | undefined): string | null {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return null;
  if (sec < 45) return "less than a minute left";
  const min = Math.round(sec / 60);
  if (min < 90) return `about ${min} min left`;
  return `about ${(min / 60).toFixed(1)} h left`;
}

function took(ms?: number): string {
  if (ms === undefined) return "";
  if (ms < 1500) return "";
  return ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`;
}

const ICON: Record<string, string> = { done: "✓", failed: "✕", waiting: "…", skipped: "–", pending: "", running: "" };

function StepRow({ step }: { step: ProgressStep }) {
  const pct = Math.round(step.pct * 100);
  const running = step.status === "running" || step.status === "waiting";
  const tone = step.status === "failed" ? "text-danger" : step.status === "waiting" ? "text-accent" : step.status === "done" ? "text-success" : running ? "text-foreground" : "text-muted-foreground";
  return (
    <li className="py-1.5" aria-current={running ? "step" : undefined}>
      <div className={`flex items-center gap-2 text-sm ${tone}`}>
        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-xs font-bold" aria-hidden>
          {step.status === "running" ? <span className="spinner" /> : ICON[step.status]}
        </span>
        <span className={running ? "font-semibold" : ""}>{step.label}</span>
        {step.status === "skipped" && <span className="text-xs text-muted-foreground">not needed</span>}
        <span className="ml-auto shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
          {step.status === "done" ? took(step.ms) : running || step.status === "failed" ? `${pct}%` : ""}
        </span>
      </div>
      {running && (
        <div className="ml-7 mt-1">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={step.label}>
            <div className={`h-full rounded-full transition-[width] duration-500 ease-out ${step.status === "waiting" ? "bg-accent/60" : "bg-accent"}`} style={{ width: `${pct}%` }} />
          </div>
          {step.note && <p className="mt-1 text-xs text-muted-foreground">{step.note}</p>}
        </div>
      )}
      {step.status === "failed" && step.note && <p className="ml-7 mt-1 text-xs text-danger">{step.note}</p>}
    </li>
  );
}

/** The step list of a run with the overall percentage, the time left, what is waiting, and what only the owner can fix. */
export default function ProgressPanel({ progress }: { progress: ProgressState }) {
  const [showEvents, setShowEvents] = useState(false);
  const visible = progress.steps.filter((s) => s.status !== "skipped" || s.note);
  const eta = progress.active ? etaText(progress.etaSec) : null;
  const events = [...progress.events].reverse();
  return (
    <section aria-label="Progress" className="mt-5 border-t border-border pt-4">
      {progress.attention && (
        <div className="mb-4 rounded-xl border border-accent/40 bg-accent-soft px-4 py-3" role="alert">
          <p className="text-sm font-semibold text-accent">Needs you: {progress.attention.text}</p>
          <p className="mt-0.5 text-sm text-foreground">{progress.attention.action}</p>
        </div>
      )}
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-mono text-2xl font-semibold tabular-nums text-foreground">{Math.round(progress.overallPct)}%</p>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {progress.active ? eta ?? "working..." : "finished"}
        </p>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={Math.round(progress.overallPct)} aria-valuemin={0} aria-valuemax={100} aria-label="Overall progress">
        <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${progress.overallPct}%` }} />
      </div>
      <ol className="mt-3 divide-y divide-border/60">
        {visible.map((s) => (
          <StepRow key={s.key} step={s} />
        ))}
      </ol>
      {events.length > 0 && (
        <div className="mt-3">
          <button type="button" onClick={() => setShowEvents((v) => !v)} className="text-xs font-medium text-muted-foreground underline-offset-2 hover:text-accent hover:underline" aria-expanded={showEvents}>
            {showEvents ? "Hide" : "Show"} what happened ({events.length})
          </button>
          {showEvents && (
            <ul className="mt-2 max-h-48 space-y-1 overflow-auto rounded-lg bg-surface-muted p-3 text-xs">
              {events.map((e, i) => (
                <li key={`${e.t}-${i}`} className={e.level === "error" ? "text-danger" : e.level === "warn" ? "text-accent" : "text-muted-foreground"}>
                  <span className="font-mono tabular-nums">{new Date(e.t).toLocaleTimeString()}</span> {e.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
