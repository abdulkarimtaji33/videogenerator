// Disk space. E: has only a few GB free, and an assembly needs several times the size of the final video in temporary files, so a run checks
// the space BEFORE the step that needs it, cleans what is safe to clean (old intermediate files of other projects), and asks the owner otherwise.

import fs from "fs";
import path from "path";

export interface DiskOps {
  freeBytes(dir: string): number;
}

const realDisk: DiskOps = {
  freeBytes(dir) {
    const s = fs.statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  },
};

export const GB = 1024 ** 3;

/** Free bytes of the drive that holds `dir`; Infinity when it cannot be read (a check that cannot run never blocks the run). */
export function freeBytes(dir: string, ops: DiskOps = realDisk): number {
  try {
    fs.mkdirSync(dir, { recursive: true });
    return ops.freeBytes(dir);
  } catch {
    return Infinity;
  }
}

/** Intermediate folders `shorts/project-N/work` of projects other than `keepId`, not touched for `olderThanDays`, biggest first. */
export function staleWorkDirs(shortsRoot: string, keepId: string, olderThanDays = 7, now = Date.now()): { dir: string; bytes: number }[] {
  const out: { dir: string; bytes: number }[] = [];
  let names: string[] = [];
  try {
    names = fs.readdirSync(shortsRoot);
  } catch {
    return out;
  }
  for (const n of names) {
    if (n === keepId) continue;
    const dir = path.join(shortsRoot, n, "work");
    try {
      const st = fs.statSync(dir);
      if (!st.isDirectory() || now - st.mtimeMs < olderThanDays * 86400_000) continue;
      out.push({ dir, bytes: dirBytes(dir) });
    } catch {
      /* no work folder */
    }
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

export function dirBytes(dir: string): number {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    try {
      n += e.isDirectory() ? dirBytes(p) : fs.statSync(p).size;
    } catch {
      /* a file that vanished */
    }
  }
  return n;
}

/**
 * Makes sure `need` bytes are free on the drive of `dir`. When they are not, the stale work folders of other projects are deleted (biggest first)
 * until they are. Throws "not enough free disk space ..." when that is still not enough (the run then asks the owner to free space).
 * Returns what was deleted. Finished videos, clips and images are never touched.
 */
export function ensureDiskSpace(dir: string, need: number, o: { shortsRoot?: string; keepId?: string; ops?: DiskOps; remove?: (d: string) => void; now?: number } = {}): { freed: string[]; freeAfter: number } {
  const ops = o.ops ?? realDisk;
  const remove = o.remove ?? ((d: string) => fs.rmSync(d, { recursive: true, force: true }));
  let free = freeBytes(dir, ops);
  const freed: string[] = [];
  if (free >= need) return { freed, freeAfter: free };
  if (o.shortsRoot) {
    for (const s of staleWorkDirs(o.shortsRoot, o.keepId ?? "", 7, o.now)) {
      remove(s.dir);
      freed.push(s.dir);
      free = freeBytes(dir, ops);
      if (free >= need) return { freed, freeAfter: free };
    }
  }
  throw new Error(`not enough free disk space: ${(free / GB).toFixed(1)} GB free, ${(need / GB).toFixed(1)} GB needed (cleaned ${freed.length} old work folder(s)).`);
}
