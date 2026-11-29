// Things only the owner can fix (sign in to Flow, close a window, add credits). The step does not fail: it shows a "Needs you" card
// on the project page and tries again every few minutes, so the run carries on by itself the moment the owner has done it.
// Nothing here ever signs in, clicks a consent screen or passes a bot check: it only waits and asks.

export interface OwnerNeed {
  text: string;
  action: string;
  /** How long to wait before looking again (ms). */
  pollMs: number;
}

/** What an error from the clip providers means for the owner, or null when it is not something a person must do. */
export function classifyOwnerNeed(message: string): OwnerNeed | null {
  if (/signed out/i.test(message)) {
    return { text: "Google Flow is signed out", action: "Open the Flow window (scripts\\flow-login.cmd) and sign in. The video continues by itself afterwards.", pollMs: 60_000 };
  }
  if (/profile is already open|Flow browser profile is already open/i.test(message)) {
    return { text: "The Flow browser profile is open in another Chrome window", action: "Close that Chrome window. The video continues by itself afterwards.", pollMs: 30_000 };
  }
  if (/not enough credits|out of credits|no credits/i.test(message)) {
    return { text: "Google Flow has no credits left", action: "Add credits in Flow, or wait for the daily reset. The video continues by itself afterwards (no clip is made twice).", pollMs: 10 * 60_000 };
  }
  if (/disk is full|no space left|not enough free disk/i.test(message)) {
    return { text: "The disk is almost full", action: "Free some space on the drive that holds backend/storage. The video continues by itself afterwards.", pollMs: 2 * 60_000 };
  }
  return null;
}

export interface OwnerWaitHooks {
  onNeed: (need: OwnerNeed) => void;
  onClear: () => void;
  sleep?: (ms: number) => Promise<void>;
  /** Give up after this long (ms). Default 8 hours. */
  maxWaitMs?: number;
  now?: () => number;
}

/** Runs `fn`; when it fails with something only the owner can fix, shows the need and tries again until it works or the wait is used up. */
export async function withOwnerWait<T>(fn: () => Promise<T>, h: OwnerWaitHooks): Promise<T> {
  const sleep = h.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = h.now ?? Date.now;
  const started = now();
  const maxWait = h.maxWaitMs ?? 8 * 3600_000;
  let waiting = false;
  for (;;) {
    try {
      const out = await fn();
      if (waiting) h.onClear();
      return out;
    } catch (e) {
      const need = classifyOwnerNeed(e instanceof Error ? e.message : String(e));
      if (!need || now() - started > maxWait) {
        if (waiting) h.onClear();
        throw e;
      }
      waiting = true;
      h.onNeed(need);
      await sleep(need.pollMs);
    }
  }
}
