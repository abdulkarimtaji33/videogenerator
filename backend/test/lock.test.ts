import { describe, expect, it } from "vitest";
import { withProjectLock, ProjectBusyError } from "../src/resilience/lock";

// Real MariaDB (this project's, MYSQL_PORT=3307): a named lock is a database feature, so it is tested against the database.
describe("project lock", () => {
  it("a second run of the same project is refused while the first holds the lock, and allowed after it ends", async () => {
    const id = 987654;
    let refused: unknown = null;
    const first = await withProjectLock(id, "video", async () => {
      try {
        await withProjectLock(id, "video", async () => "second");
      } catch (e) {
        refused = e;
      }
      return "first";
    });
    expect(first).toBe("first");
    expect(refused).toBeInstanceOf(ProjectBusyError);
    expect(await withProjectLock(id, "video", async () => "again")).toBe("again");
  });
  it("different projects and different kinds do not block each other", async () => {
    const out = await withProjectLock(1001, "video", async () => withProjectLock(1002, "video", async () => withProjectLock(1001, "plan", async () => "ok")));
    expect(out).toBe("ok");
  });
  it("the lock is released when the run fails", async () => {
    await expect(withProjectLock(1003, "video", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await withProjectLock(1003, "video", async () => "free")).toBe("free");
  });
});
