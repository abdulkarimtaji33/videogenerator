import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, describe, expect, it } from "vitest";
import { classifyOwnerNeed, withOwnerWait } from "../src/resilience/owner";
import { ensureDiskSpace, freeBytes, staleWorkDirs, GB } from "../src/resilience/disk";
import { withTimeout } from "../src/resilience/timeout";
import { isTransientNetworkError } from "../src/projectVideo";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "resil-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("owner needs", () => {
  it("recognises what only the owner can fix, and nothing else", () => {
    expect(classifyOwnerNeed("No clip provider could generate this clip: google-flow failed (Google Flow is signed out. Run ...)")?.text).toMatch(/signed out/);
    expect(classifyOwnerNeed("The Flow browser profile is already open in another Chrome window ... Close that window")?.text).toMatch(/profile/);
    expect(classifyOwnerNeed("not enough credits")?.pollMs).toBeGreaterThanOrEqual(600_000);
    expect(classifyOwnerNeed("Timeout 30000ms exceeded")).toBeNull();
  });

  it("waits, shows the need, and carries on when the owner has fixed it (no clip is lost)", async () => {
    let calls = 0;
    const needs: string[] = [];
    let cleared = 0;
    const sleeps: number[] = [];
    const out = await withOwnerWait(
      async () => {
        calls++;
        if (calls < 3) throw new Error("Google Flow is signed out.");
        return "clip";
      },
      { onNeed: (n) => needs.push(n.text), onClear: () => cleared++, sleep: async (ms) => void sleeps.push(ms) }
    );
    expect(out).toBe("clip");
    expect(calls).toBe(3);
    expect(needs).toHaveLength(2);
    expect(cleared).toBe(1);
    expect(sleeps).toEqual([60_000, 60_000]);
  });

  it("an error that is not the owner's to fix is thrown at once", async () => {
    await expect(withOwnerWait(async () => Promise.reject(new Error("boom")), { onNeed: () => undefined, onClear: () => undefined, sleep: async () => undefined })).rejects.toThrow("boom");
  });

  it("gives up after the maximum wait and clears the card", async () => {
    let t = 0;
    let cleared = 0;
    await expect(
      withOwnerWait(async () => Promise.reject(new Error("Google Flow is signed out.")), {
        onNeed: () => undefined,
        onClear: () => cleared++,
        sleep: async (ms) => void (t += ms),
        now: () => t,
        maxWaitMs: 5 * 60_000,
      })
    ).rejects.toThrow(/signed out/);
    expect(cleared).toBe(1);
  });
});

describe("disk space", () => {
  it("does nothing when there is enough room", () => {
    const r = ensureDiskSpace(root, 1 * GB, { ops: { freeBytes: () => 5 * GB } });
    expect(r.freed).toEqual([]);
  });

  it("deletes the biggest stale work folder of another project first, never the current one, and stops when there is enough room", () => {
    const shorts = path.join(root, "shorts");
    const mk = (id: string, bytes: number, ageDays: number) => {
      const w = path.join(shorts, id, "work");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "x.bin"), Buffer.alloc(bytes));
      const t = new Date(Date.now() - ageDays * 86400_000);
      fs.utimesSync(w, t, t);
    };
    mk("project-1", 3000, 20);
    mk("project-2", 9000, 20);
    mk("project-3", 5000, 1); // too recent
    mk("project-4", 7000, 20); // the current project
    expect(staleWorkDirs(shorts, "project-4").map((s) => path.basename(path.dirname(s.dir)))).toEqual(["project-2", "project-1"]);

    let free = 1 * GB;
    const removed: string[] = [];
    const r = ensureDiskSpace(root, 2 * GB, {
      shortsRoot: shorts,
      keepId: "project-4",
      ops: { freeBytes: () => free },
      remove: (d) => {
        removed.push(path.basename(path.dirname(d)));
        free += 2 * GB; // each deleted folder frees room
      },
    });
    expect(removed).toEqual(["project-2"]); // enough after the first
    expect(r.freed).toHaveLength(1);
  });

  it("asks for help (throws a message the owner card understands) when cleaning is not enough", () => {
    expect(() => ensureDiskSpace(root, 9 * GB, { shortsRoot: path.join(root, "none"), ops: { freeBytes: () => 1 * GB } })).toThrow(/not enough free disk space/);
    expect(classifyOwnerNeed("not enough free disk space: 1.0 GB free")?.text).toMatch(/disk/);
  });

  it("a drive that cannot be read never blocks a run", () => {
    expect(
      freeBytes(root, {
        freeBytes: () => {
          throw new Error("no statfs");
        },
      })
    ).toBe(Infinity);
  });
});

describe("timeout", () => {
  it("a step that never answers is stopped, with a message the network retry treats as a moment's trouble", async () => {
    const err = await withTimeout(() => new Promise<never>(() => undefined), 20, "the voice").catch((e) => e);
    expect(String(err.message)).toMatch(/Timeout 20ms exceeded/);
    expect(isTransientNetworkError(err)).toBe(true);
  });
  it("a step that finishes in time returns its value", async () => {
    expect(await withTimeout(async () => 7, 1000, "x")).toBe(7);
  });
});

import { ensureVoiceServer } from "../src/resilience/gpu";
describe("GPU autostart", () => {
  it("does not start anything when the speech server already answers", async () => {
    let started = 0;
    const ok = await ensureVoiceServer({ health: async () => ({ online: true, keyOk: true }), start: () => void started++, sleep: async () => undefined });
    expect(ok).toBe(true);
    expect(started).toBe(0);
  });
  it("starts the GPU side once and waits until the server answers", async () => {
    let started = 0;
    let polls = 0;
    const events: string[] = [];
    const ok = await ensureVoiceServer({
      health: async () => ({ online: ++polls > 4, keyOk: true }),
      start: () => void started++,
      sleep: async () => undefined,
      onEvent: (t) => events.push(t),
    });
    expect(ok).toBe(true);
    expect(started).toBe(1);
    expect(events.some((e) => /back/.test(e))).toBe(true);
  });
  it("gives up after the maximum wait", async () => {
    let t = 0;
    const ok = await ensureVoiceServer({ health: async () => ({ online: false, keyOk: null }), start: () => undefined, sleep: async (ms) => void (t += ms), now: () => t, maxWaitMs: 120_000, pollMs: 30_000 });
    expect(ok).toBe(false);
  });
  it("a server that answers with the wrong key counts as down", async () => {
    let started = 0;
    await ensureVoiceServer({ health: async () => ({ online: true, keyOk: false }), start: () => void started++, sleep: async () => undefined, maxWaitMs: 1000, pollMs: 500, now: (() => { let t = 0; return () => (t += 600); })() });
    expect(started).toBe(1);
  });
});
