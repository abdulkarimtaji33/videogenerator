// Live progress of a project run: the list of steps, each with its own percentage, an overall percentage and the time left.
// The pipeline reports with begin/tick/end; the state lives in memory and is saved (at most every 2 s) to projects.progress_json,
// which the project page reads. Measured step times (table step_timings) make the time-left estimate better with every run.
//
//   const p = progressOf(projectId);
//   p.start("video", videoSteps({clips: 6}));
//   p.begin("clips", { total: 6 }); p.tick("clips", 2, { pct: 0.4, note: "Flow 40%" }); p.end("clips");
//   p.event("warn", "Flow is busy, waiting"); p.attention("Sign in to Flow", "Open the Flow window and sign in");

export type StepStatus = "pending" | "running" | "done" | "skipped" | "failed" | "waiting";

export interface StepDef {
  key: string;
  label: string;
  /** Expected duration in ms (all units together). The weights of the overall percentage are these, so the bar follows real time. */
  expectedMs: number;
  /** How many units the step has (images, clips, lines); learned times are per unit. */
  units?: number;
}

export interface Step extends StepDef {
  status: StepStatus;
  done: number;
  total: number;
  /** 0..1 */
  pct: number;
  note?: string;
  startedAt?: number;
  endedAt?: number;
  ms?: number;
}

export interface ProgressEvent {
  t: number;
  level: "info" | "warn" | "error";
  text: string;
}

export interface Progress {
  runId: number;
  kind: string;
  active: boolean;
  /** 0..100 */
  overallPct: number;
  etaSec: number | null;
  steps: Step[];
  events: ProgressEvent[];
  attention?: { text: string; action: string };
  updatedAt: number;
}

/** Where progress goes. The default sink writes projects.progress_json; tests inject their own. */
export interface Sink {
  save(projectId: number, p: Progress): Promise<void>;
  timing(projectId: number, step: string, units: number, ms: number): Promise<void>;
  /** Median ms per unit of earlier runs, by step key. */
  learned(): Promise<Record<string, number>>;
}

const MAX_EVENTS = 60;
const SAVE_EVERY_MS = 2000;

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** Overall percentage and time left from the steps. Pure, so it is tested. */
export function summarize(steps: Step[], now = Date.now()): { overallPct: number; etaSec: number | null } {
  const total = steps.reduce((n, s) => n + (s.status === "skipped" ? 0 : s.expectedMs), 0);
  if (total <= 0) return { overallPct: 0, etaSec: null };
  let doneMs = 0;
  let leftMs = 0;
  let known = false;
  for (const s of steps) {
    if (s.status === "skipped") continue;
    if (s.status === "done") {
      doneMs += s.expectedMs;
      continue;
    }
    const pct = s.status === "failed" ? s.pct : clamp01(s.pct);
    doneMs += s.expectedMs * pct;
    if (s.status === "running" || s.status === "waiting") {
      // A running step that reports its own percentage is timed by its own pace; otherwise by what it is expected to take.
      const elapsed = s.startedAt !== undefined ? now - s.startedAt : 0;
      if (pct >= 0.05 && elapsed > 3000) {
        leftMs += (elapsed / pct) * (1 - pct);
        known = true;
      } else leftMs += s.expectedMs * (1 - pct);
    } else leftMs += s.expectedMs;
  }
  return { overallPct: Math.min(100, Math.round((doneMs / total) * 1000) / 10), etaSec: known || leftMs > 0 ? Math.round(leftMs / 1000) : 0 };
}

export class Tracker {
  private p: Progress;
  private lastSave = 0;
  private timer: NodeJS.Timeout | null = null;
  private learned: Record<string, number> = {};

  constructor(private projectId: number, private sink: Sink, private now: () => number = Date.now) {
    this.p = { runId: this.now(), kind: "", active: false, overallPct: 0, etaSec: null, steps: [], events: [], updatedAt: this.now() };
  }

  /** The current state (a copy), as the page gets it. */
  snapshot(): Progress {
    return JSON.parse(JSON.stringify(this.p));
  }

  /** Begins a run with its list of steps. Steps measured in earlier runs get their learned duration. */
  async start(kind: string, defs: StepDef[]): Promise<void> {
    try {
      this.learned = await this.sink.learned();
    } catch {
      this.learned = {};
    }
    this.p = {
      runId: this.now(),
      kind,
      active: true,
      overallPct: 0,
      etaSec: null,
      steps: defs.map((d) => ({ ...d, expectedMs: this.learned[d.key] ? Math.max(500, Math.round(this.learned[d.key] * (d.units ?? 1))) : d.expectedMs, status: "pending", done: 0, total: 1, pct: 0 })),
      events: this.p.events.slice(-10),
      updatedAt: this.now(),
    };
    this.touch(true);
  }

  private step(key: string): Step | undefined {
    return this.p.steps.find((s) => s.key === key);
  }

  /** A step starts. Any other running step is finished first (the pipeline is sequential), unless `parallel` is set. */
  begin(key: string, o: { total?: number; note?: string; parallel?: boolean } = {}): void {
    const s = this.step(key);
    if (!s) return;
    if (!o.parallel) for (const r of this.p.steps) if (r !== s && r.status === "running") this.close(r, "done");
    s.status = "running";
    s.total = Math.max(1, o.total ?? 1);
    s.done = 0;
    s.pct = 0;
    s.note = o.note;
    s.startedAt = this.now();
    s.endedAt = undefined;
    this.touch(true);
  }

  /** Work done in a step: `done` of its total units, or an explicit 0..1 `pct` (a clip's own percentage, an encode). */
  tick(key: string, done: number, o: { pct?: number; note?: string } = {}): void {
    const s = this.step(key);
    if (!s) return;
    if (s.status === "pending") this.begin(key, { total: s.total });
    s.status = s.status === "waiting" ? "running" : s.status;
    s.done = Math.min(done, s.total);
    // Whole units finished plus the fraction of the unit in progress.
    s.pct = clamp01(o.pct !== undefined ? (Math.floor(done) + clamp01(o.pct)) / s.total : done / s.total);
    if (o.note !== undefined) s.note = o.note;
    this.touch();
  }

  /** The step is waiting for something (a busy profile, a network drop, credits). It shows as waiting, not as stuck. */
  wait(key: string, note: string): void {
    const s = this.step(key);
    if (!s) return;
    s.status = "waiting";
    s.note = note;
    this.event("warn", `${s.label}: ${note}`);
    this.touch(true);
  }

  end(key: string, o: { ok?: boolean; note?: string } = {}): void {
    const s = this.step(key);
    if (!s) return;
    this.close(s, o.ok === false ? "failed" : "done", o.note);
    this.touch(true);
  }

  skip(key: string, note?: string): void {
    const s = this.step(key);
    if (!s) return;
    s.status = "skipped";
    if (note) s.note = note;
    this.touch(true);
  }

  private close(s: Step, status: "done" | "failed", note?: string): void {
    s.status = status;
    s.endedAt = this.now();
    s.ms = s.startedAt !== undefined ? s.endedAt - s.startedAt : undefined;
    if (status === "done") {
      s.pct = 1;
      s.done = s.total;
      if (s.ms !== undefined) void this.sink.timing(this.projectId, s.key, s.total, s.ms).catch(() => undefined);
    }
    if (note !== undefined) s.note = note;
  }

  event(level: ProgressEvent["level"], text: string): void {
    this.p.events.push({ t: this.now(), level, text: text.slice(0, 300) });
    if (this.p.events.length > MAX_EVENTS) this.p.events.splice(0, this.p.events.length - MAX_EVENTS);
    this.touch();
  }

  /** Something only the owner can do (sign in, close a window). Shown as a card on the page until cleared. */
  attention(text: string, action: string): void {
    this.p.attention = { text, action };
    this.event("error", `${text} - ${action}`);
    this.touch(true);
  }

  clearAttention(): void {
    if (this.p.attention) {
      this.p.attention = undefined;
      this.touch(true);
    }
  }

  /** The run is over. A failed run marks its running step failed; a finished run is 100%. */
  finish(ok: boolean, note?: string): void {
    for (const s of this.p.steps) {
      if (s.status === "running" || s.status === "waiting") this.close(s, ok ? "done" : "failed", ok ? undefined : note);
    }
    if (ok) for (const s of this.p.steps) if (s.status === "pending") s.status = "skipped";
    this.p.active = false;
    this.touch(true);
  }

  private touch(force = false): void {
    const sum = summarize(this.p.steps, this.now());
    this.p.overallPct = sum.overallPct;
    this.p.etaSec = this.p.active ? sum.etaSec : 0;
    this.p.updatedAt = this.now();
    const due = this.now() - this.lastSave >= SAVE_EVERY_MS;
    if (force || due) this.flush();
    else if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), SAVE_EVERY_MS - (this.now() - this.lastSave));
      this.timer.unref?.();
    }
  }

  /** Saves now. A failed save is ignored: progress is a view, it must never stop the pipeline. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.lastSave = this.now();
    void this.sink.save(this.projectId, this.snapshot()).catch(() => undefined);
  }
}

// ---- the registry: one tracker per project, with the database as its sink -------------------------------------------------

const trackers = new Map<number, Tracker>();
let defaultSink: Sink | null = null;

export function setDefaultSink(s: Sink | null): void {
  defaultSink = s;
  trackers.clear();
}

function dbSink(): Sink {
  // Loaded lazily so tests that never touch the database do not need it.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { query } = require("../db") as typeof import("../db");
  return {
    async save(projectId, p) {
      await query("UPDATE projects SET progress_json = ? WHERE id = ?", [JSON.stringify(p), projectId]);
    },
    async timing(projectId, step, units, ms) {
      await query("INSERT INTO step_timings (project_id, step, units, ms) VALUES (?,?,?,?)", [projectId, step, Math.max(1, Math.round(units)), Math.round(ms)]);
    },
    async learned() {
      const rows = await query<any[]>("SELECT step, ms / units AS per FROM (SELECT step, ms, units FROM step_timings ORDER BY id DESC LIMIT 400) t");
      const by: Record<string, number[]> = {};
      for (const r of rows) (by[r.step] ??= []).push(Number(r.per));
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(by)) {
        v.sort((a, b) => a - b);
        out[k] = v[Math.floor(v.length / 2)];
      }
      return out;
    },
  };
}

/** The live state of a project's run in this process, or null when nothing has run here since the server started. */
export function liveProgress(projectId: number): Progress | null {
  return trackers.get(projectId)?.snapshot() ?? null;
}

export function progressOf(projectId: number): Tracker {
  let t = trackers.get(projectId);
  if (!t) {
    t = new Tracker(projectId, defaultSink ?? dbSink());
    trackers.set(projectId, t);
  }
  return t;
}

// ---- the steps -------------------------------------------------------------------------------------------------------------

/** Steps of the plan: text steps are quick, the image steps depend on how many images there are. */
export function planSteps(o: { anchors?: number; shots?: number; localized?: boolean; planReview?: boolean } = {}): StepDef[] {
  const img = 7000;
  return [
    { key: "brief", label: "Creative brief", expectedMs: 8000 },
    { key: "facts", label: "Facts", expectedMs: 15000 },
    { key: "hook", label: "Hook", expectedMs: 8000 },
    { key: "seo", label: "Title and description", expectedMs: 8000 },
    { key: "script", label: "Script", expectedMs: 25000 },
    { key: "review", label: "Script checks", expectedMs: 15000 },
    { key: "translating", label: "Spoken language", expectedMs: o.localized === false ? 1 : 25000 },
    { key: "plan review", label: "Plan review", expectedMs: o.planReview === false ? 1 : 60000 },
    { key: "anchors", label: "Character and object images", expectedMs: img * (o.anchors ?? 3), units: o.anchors ?? 3 },
    { key: "shots", label: "Shot images", expectedMs: img * (o.shots ?? 6), units: o.shots ?? 6 },
  ];
}

/** Steps of the video: clips dominate (a Flow clip takes about 2.5 minutes). */
export function videoSteps(o: { clips?: number; clipsToMake?: number } = {}): StepDef[] {
  const n = o.clips ?? 6;
  const make = o.clipsToMake ?? n;
  return [
    { key: "voice check", label: "Voice server check", expectedMs: 3000 },
    { key: "clips", label: "Video clips", expectedMs: Math.max(1, make) * 150000, units: Math.max(1, make) },
    { key: "narration", label: "Voices and word timings", expectedMs: n * 15000, units: n },
    { key: "prep", label: "Clips prepared for the edit", expectedMs: n * 20000, units: n },
    { key: "edit plan", label: "Edit plan", expectedMs: 3000 },
    { key: "picture", label: "Picture built", expectedMs: 120000 },
    { key: "loudness", label: "Loudness measured", expectedMs: 15000 },
    { key: "encode", label: "Final encode", expectedMs: 300000 },
    { key: "graphics", label: "Graphics", expectedMs: 1 },
    { key: "qa", label: "Quality checks", expectedMs: 40000 },
    { key: "thumbnails", label: "Thumbnails", expectedMs: 10000 },
  ];
}
