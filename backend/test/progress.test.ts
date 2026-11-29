import { describe, expect, it } from "vitest";
import { Tracker, summarize, videoSteps, planSteps, type Progress, type Sink } from "../src/progress/tracker";

// The sink is an in-memory recorder (the real one writes projects.progress_json); the tracker logic itself runs for real.
function recorder(learned: Record<string, number> = {}) {
  const saved: Progress[] = [];
  const timings: { step: string; units: number; ms: number }[] = [];
  const sink: Sink = {
    async save(_id, p) {
      saved.push(p);
    },
    async timing(_id, step, units, ms) {
      timings.push({ step, units, ms });
    },
    async learned() {
      return learned;
    },
  };
  return { sink, saved, timings };
}
const clock = () => {
  let t = 1_000_000;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

describe("tracker", () => {
  it("overall percentage follows the expected time of each step", async () => {
    const c = clock();
    const r = recorder();
    const t = new Tracker(1, r.sink, c.now);
    await t.start("video", [
      { key: "a", label: "A", expectedMs: 1000 },
      { key: "b", label: "B", expectedMs: 3000 },
    ]);
    t.begin("a");
    c.advance(1000);
    t.end("a");
    expect(t.snapshot().overallPct).toBe(25);
    t.begin("b", { total: 4 });
    t.tick("b", 2);
    expect(t.snapshot().overallPct).toBe(62.5);
    t.tick("b", 2, { pct: 0.5 });
    expect(t.snapshot().steps[1].pct).toBe(0.625);
  });

  it("a unit with its own percentage counts as a part of a unit (clip 3 of 6 at 50% = 2.5/6)", async () => {
    const r = recorder();
    const t = new Tracker(1, r.sink);
    await t.start("video", [{ key: "clips", label: "Clips", expectedMs: 6000, units: 6 }]);
    t.begin("clips", { total: 6 });
    t.tick("clips", 2, { pct: 0.5, note: "Flow 50%" });
    const s = t.snapshot().steps[0];
    expect(s.pct).toBeCloseTo(2.5 / 6, 5);
    expect(s.note).toBe("Flow 50%");
  });

  it("beginning a step finishes the one still running, and a finished step is recorded as a timing", async () => {
    const c = clock();
    const r = recorder();
    const t = new Tracker(1, r.sink, c.now);
    await t.start("plan", [
      { key: "a", label: "A", expectedMs: 1000 },
      { key: "b", label: "B", expectedMs: 1000 },
    ]);
    t.begin("a");
    c.advance(1500);
    t.begin("b");
    const snap = t.snapshot();
    expect(snap.steps[0].status).toBe("done");
    expect(snap.steps[0].ms).toBe(1500);
    await new Promise((res) => setTimeout(res, 5));
    expect(r.timings).toEqual([{ step: "a", units: 1, ms: 1500 }]);
  });

  it("learned per-unit times replace the defaults", async () => {
    const r = recorder({ clips: 40_000 });
    const t = new Tracker(1, r.sink);
    await t.start("video", videoSteps({ clips: 4, clipsToMake: 4 }));
    expect(t.snapshot().steps.find((s) => s.key === "clips")?.expectedMs).toBe(160_000);
  });

  it("a waiting step shows as waiting with its reason and leaves an event; attention is a card until cleared", async () => {
    const r = recorder();
    const t = new Tracker(1, r.sink);
    await t.start("video", videoSteps());
    t.begin("clips", { total: 6 });
    t.wait("clips", "the Flow profile is busy");
    expect(t.snapshot().steps.find((s) => s.key === "clips")?.status).toBe("waiting");
    t.attention("Flow is signed out", "Sign in to Flow in the Flow window");
    expect(t.snapshot().attention?.action).toMatch(/Sign in/);
    t.clearAttention();
    expect(t.snapshot().attention).toBeUndefined();
    expect(t.snapshot().events.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps only the last 60 events", async () => {
    const t = new Tracker(1, recorder().sink);
    await t.start("x", [{ key: "a", label: "A", expectedMs: 1000 }]);
    for (let i = 0; i < 100; i++) t.event("info", `e${i}`);
    const ev = t.snapshot().events;
    expect(ev).toHaveLength(60);
    expect(ev[59].text).toBe("e99");
  });

  it("finish(true) is 100% and skips what never ran; finish(false) marks the running step failed", async () => {
    const t = new Tracker(1, recorder().sink);
    await t.start("x", [
      { key: "a", label: "A", expectedMs: 1000 },
      { key: "b", label: "B", expectedMs: 1000 },
    ]);
    t.begin("a");
    t.finish(true);
    const s = t.snapshot();
    expect(s.active).toBe(false);
    expect(s.steps.map((x) => x.status)).toEqual(["done", "skipped"]);
    expect(s.overallPct).toBe(100);

    const f = new Tracker(2, recorder().sink);
    await f.start("x", [{ key: "a", label: "A", expectedMs: 1000 }]);
    f.begin("a");
    f.finish(false, "boom");
    expect(f.snapshot().steps[0].status).toBe("failed");
    expect(f.snapshot().steps[0].note).toBe("boom");
  });

  it("saves at most every 2 s while ticking, but always when a step begins or ends", async () => {
    const c = clock();
    const r = recorder();
    const t = new Tracker(1, r.sink, c.now);
    await t.start("x", [{ key: "a", label: "A", expectedMs: 1000, units: 100 }]);
    t.begin("a", { total: 100 });
    const before = r.saved.length;
    for (let i = 1; i <= 50; i++) {
      c.advance(10);
      t.tick("a", i);
    }
    expect(r.saved.length).toBe(before); // 500 ms of ticks: no extra save
    t.end("a");
    expect(r.saved.length).toBe(before + 1);
  });
});

describe("summarize", () => {
  it("time left uses the pace of a running step that reports its own percentage", () => {
    const steps = [
      { key: "e", label: "E", expectedMs: 300_000, status: "running", done: 0, total: 1, pct: 0.25, startedAt: 0 },
    ] as any;
    // 25% in 60 s -> 180 s left, whatever the default expectation was
    expect(summarize(steps, 60_000).etaSec).toBe(180);
  });
  it("a plan with fewer anchors and shots expects less time", () => {
    const small = planSteps({ anchors: 1, shots: 2 }).reduce((n, s) => n + s.expectedMs, 0);
    const big = planSteps({ anchors: 4, shots: 8 }).reduce((n, s) => n + s.expectedMs, 0);
    expect(small).toBeLessThan(big);
  });
});
