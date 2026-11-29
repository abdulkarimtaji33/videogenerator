// Who has a Chrome profile open? Used by the Flow worker when its profile is "in use": a window left behind by an earlier automation run (launched by
// Playwright, so it carries --remote-debugging-pipe, and its node process is gone) is safe to close; a window a person opened (no such flag, for example
// from scripts/flow-profile-chrome.cmd) is NEVER closed by the worker. Get-CimInstance and taskkill do not work on this PC, so wmic lists the processes
// and process.kill closes them.
import { execFileSync } from "child_process";
import path from "path";

export interface ChromeHolder {
  pid: number;
  parentPid: number;
  /** Started by an automation tool (Playwright passes --remote-debugging-pipe). */
  automation: boolean;
  /** The process that started it is gone: nothing owns this Chrome any more. */
  orphan: boolean;
  /** The top process of the browser (the ones with --type=... are its helpers). */
  main: boolean;
}

const norm = (p: string) => path.resolve(p).toLowerCase();

/** Chrome processes whose --user-data-dir is this profile. Empty off Windows or when wmic is not there. */
export function chromeHoldersOf(profileDir: string): ChromeHolder[] {
  if (process.platform !== "win32") return [];
  let out = "";
  try {
    out = execFileSync("wmic", ["process", "where", "name='chrome.exe'", "get", "ProcessId,ParentProcessId,CommandLine", "/format:csv"], { encoding: "utf-8", timeout: 20_000, windowsHide: true });
  } catch {
    return [];
  }
  const alive = new Set<number>();
  const rows: { pid: number; ppid: number; cmd: string }[] = [];
  for (const line of out.split(/\r?\n/)) {
    const parts = line.split(",");
    if (parts.length < 4) continue;
    const pid = Number(parts[parts.length - 1]);
    const ppid = Number(parts[parts.length - 2]);
    if (!Number.isFinite(pid) || !Number.isFinite(ppid)) continue;
    alive.add(pid);
    rows.push({ pid, ppid, cmd: parts.slice(1, parts.length - 2).join(",") });
  }
  const want = norm(profileDir);
  const holders: ChromeHolder[] = [];
  for (const r of rows) {
    const m = /--user-data-dir=(?:"([^"]+)"|(\S+))/i.exec(r.cmd);
    if (!m) continue;
    if (norm(m[1] ?? m[2]) !== want) continue;
    const main = !/--type=/.test(r.cmd);
    holders.push({ pid: r.pid, parentPid: r.ppid, automation: /--remote-debugging-pipe|--remote-debugging-port/.test(r.cmd), main, orphan: main && !alive.has(r.ppid) });
  }
  return holders;
}

/** Closes the automation Chrome windows of this profile that nothing owns any more. Returns the pids it closed (never a person's window). */
export function closeOrphanAutomationChrome(profileDir: string): number[] {
  const holders = chromeHoldersOf(profileDir);
  const stale = holders.filter((h) => h.main && h.automation && h.orphan);
  const closed: number[] = [];
  for (const h of stale) {
    // the whole browser: the main process and its helpers
    for (const x of holders) {
      if (x.pid === h.pid || x.parentPid === h.pid) {
        try {
          process.kill(x.pid);
          closed.push(x.pid);
        } catch {
          /* already gone */
        }
      }
    }
  }
  return closed;
}
