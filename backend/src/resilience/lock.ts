// One run per project at a time, enforced by the database, not by hope. enqueueVideoOnce stops a second JOB, but a restart that recovers
// a job while an old process is still finishing, or two backends on one database, could still make a second set of paid clips.
// A MariaDB named lock is held on its own connection for the whole run; it disappears by itself if the process dies.

import { getPool } from "../db";

export class ProjectBusyError extends Error {
  constructor(public projectId: number, public kind: string) {
    super(`Project ${projectId} already has a ${kind} run in progress (another worker holds its lock). Nothing was started, so no credits were spent.`);
    this.name = "ProjectBusyError";
  }
}

const lockName = (projectId: number, kind: string) => `shotcraft:${kind}:${projectId}`;

/** Runs `fn` while holding the project's lock; throws ProjectBusyError at once when someone else holds it. */
export async function withProjectLock<T>(projectId: number, kind: string, fn: () => Promise<T>): Promise<T> {
  const conn = await getPool().getConnection();
  const name = lockName(projectId, kind);
  try {
    const [rows] = await conn.query("SELECT GET_LOCK(?, 0) AS got", [name]);
    if (Number((rows as any[])[0]?.got) !== 1) throw new ProjectBusyError(projectId, kind);
    try {
      return await fn();
    } finally {
      await conn.query("SELECT RELEASE_LOCK(?)", [name]).catch(() => undefined);
    }
  } finally {
    conn.release();
  }
}
