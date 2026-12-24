import { Database, type SQLQueryBindings } from "bun:sqlite";
import { lstatSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import type { SpanSample } from "@todo/profiler";
import type { Store } from "@todo/store";
import { Effect, Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  closeFolderToOthers,
  openToOthers,
} from "../../../scripts/test-files.ts";
import { dailySnapshots } from "../src/daily-snapshots.ts";
import type { JobClock } from "../src/job.ts";
import {
  causeLinks,
  classifyFailure,
  failureCollapseMs,
  recordsFailure,
  storageFault,
} from "../src/job-failure.ts";

function schemaFailure() {
  try {
    Schema.decodeUnknownSync(Schema.String)(1);
  } catch (error) {
    return error;
  }
  throw new Error("Expected a decode failure");
}

it("classifies a SQLite fault by its code as storage, whatever its message says", () => {
  for (const code of [
    "SQLITE_BUSY",
    "SQLITE_FULL",
    "SQLITE_READONLY",
    "SQLITE_CONSTRAINT_TRIGGER",
    "SQLITE_CANTOPEN",
  ])
    expect(
      classifyFailure(Object.assign(new Error("anything"), { code })),
      code,
    ).toBe("storage");
  // Only a code that starts with SQLITE_ is storage: not its message, not a
  // code that merely contains it, not a code that is not text.
  expect(classifyFailure(new Error("SQLITE_BUSY"))).toBe("internal");
  for (const code of ["NOT_SQLITE_BUSY", "sqlite_busy", "", 5, null])
    expect(
      classifyFailure(Object.assign(new Error("x"), { code })),
      String(code),
    ).toBe("internal");
});

it("classifies a failed decode as validation, an interruption as aborted and the rest as internal", () => {
  expect(classifyFailure(schemaFailure())).toBe("validation");
  const abort = new AbortController();
  abort.abort();
  expect(classifyFailure(abort.signal.reason)).toBe("aborted");
  expect(
    classifyFailure(Object.assign(new Error("stop"), { name: "AbortError" })),
  ).toBe("aborted");
  for (const other of [
    new Error("boom"),
    Object.assign(new Error("missing"), { code: "ENOENT" }),
    "a string",
    null,
    undefined,
    42,
  ])
    expect(classifyFailure(other)).toBe("internal");
});

it("checks the code before the name, so a SQLite error is never aborted", () => {
  expect(
    classifyFailure(
      Object.assign(new Error("x"), {
        name: "AbortError",
        code: "SQLITE_IOERR",
      }),
    ),
  ).toBe("storage");
});

it("records a first failure and holds the same kind back for a minute of the job's clock", () => {
  expect(failureCollapseMs).toBe(60_000);
  const at = 1_000_000;
  expect(recordsFailure(undefined, at)).toBe(true);
  expect(recordsFailure(at, at)).toBe(false);
  expect(recordsFailure(at, at + 1_000)).toBe(false);
  expect(recordsFailure(at, at + 59_999)).toBe(false);
});

it("records again at exactly a minute and after", () => {
  const at = 1_000_000;
  expect(recordsFailure(at, at + 60_000)).toBe(true);
  expect(recordsFailure(at, at + 60_001)).toBe(true);
  expect(recordsFailure(at, at + 86_400_000)).toBe(true);
});

it("records when the clock was set back, so a moved clock cannot silence a job", () => {
  const at = 1_000_000;
  expect(recordsFailure(at, at - 1)).toBe(true);
  expect(recordsFailure(at, at - 86_400_000)).toBe(true);
});

it("classifies a refused disk by its code as storage: no space, quota, read-only, I/O, permission", () => {
  for (const code of ["ENOSPC", "EDQUOT", "EROFS", "EIO", "EACCES", "EPERM"])
    expect(
      classifyFailure(Object.assign(new Error("anything"), { code })),
      code,
    ).toBe("storage");
  // Other filesystem codes are not the disk refusing.
  for (const code of ["ENOENT", "EEXIST", "EISDIR", "ECONNRESET", "enospc"])
    expect(
      classifyFailure(Object.assign(new Error("anything"), { code })),
      code,
    ).toBe("internal");
  // The message is never read.
  expect(classifyFailure(new Error("ENOSPC: no space left on device"))).toBe(
    "internal",
  );
});

it("finds a storage code on a wrapped cause, up to four links from the error", () => {
  const wrapped = (code: string, links: number) => {
    let error: Error = Object.assign(new Error("root"), { code });
    for (let link = 0; link < links; link++)
      error = new Error(`wrapper ${link}`, { cause: error });
    return error;
  };
  expect(causeLinks).toBe(4);
  expect(storageFault(wrapped("SQLITE_FULL", 0))).toBe(true);
  expect(classifyFailure(wrapped("SQLITE_FULL", 1))).toBe("storage");
  expect(classifyFailure(wrapped("ENOSPC", 3))).toBe("storage");
  expect(classifyFailure(wrapped("EROFS", 4))).toBe("storage");
  // A fifth link is past the walk.
  expect(classifyFailure(wrapped("SQLITE_FULL", 5))).toBe("internal");
  // A cause that is not an error, or carries no code, is not storage.
  expect(classifyFailure(new Error("x", { cause: "SQLITE_BUSY" }))).toBe(
    "internal",
  );
  expect(classifyFailure(new Error("x", { cause: new Error("y") }))).toBe(
    "internal",
  );
});

it("ends at the bound on a cause that points back, and does not follow an AggregateError's members", () => {
  const first = new Error("first");
  const second = new Error("second", { cause: first });
  Object.assign(first, { cause: second });
  expect(classifyFailure(first)).toBe("internal");
  const disk = Object.assign(new Error("disk"), { code: "ENOSPC" });
  expect(classifyFailure(new AggregateError([disk], "cleanup failed"))).toBe(
    "internal",
  );
});

it("lets a Schema failure and a storage code decide before an abort", () => {
  const abortWithDisk = Object.assign(new Error("x"), {
    name: "AbortError",
    cause: Object.assign(new Error("y"), { code: "EIO" }),
  });
  expect(classifyFailure(abortWithDisk)).toBe("storage");
  expect(classifyFailure(schemaFailure())).toBe("validation");
});

it("classifies an AggregateError with an attached storage cause as storage while keeping bare AggregateErrors internal", () => {
  const disk = Object.assign(new Error("disk full"), { code: "ENOSPC" });
  expect(
    classifyFailure(
      new AggregateError([disk], "cleanup failed", { cause: disk }),
    ),
  ).toBe("storage");
  expect(classifyFailure(new AggregateError([disk], "cleanup failed"))).toBe(
    "internal",
  );
});

it("classifies an existing 0500 snapshots folder during dailySnapshots as storage without leaking message or path", () => {
  const scratch = createScratchDirectory("p3-job-failure-");
  const snapshots = join(scratch.path, "snapshots");
  mkdirSync(snapshots, { mode: 0o700 });
  openToOthers(snapshots, 0o500);
  const db = new Database(":memory:");
  try {
    db.exec(
      "CREATE TABLE owner (singleton INTEGER PRIMARY KEY CHECK (singleton = 1)) STRICT; INSERT INTO owner VALUES (1);",
    );
    const store = {
      databasePath: join(scratch.path, "todo.db"),
      readCut(
        read: (lease: {
          all: (sql: string, ...args: SQLQueryBindings[]) => readonly unknown[];
          measureRead: <A>(_phase: unknown, run: () => A) => A;
        }) => unknown,
      ) {
        return {
          value: read({
            all: (sql, ...args) => db.prepare(sql).all(...args),
            measureRead: (_phase, run) => run(),
          }),
          marker: { generation: 1, seq: 0 },
        };
      },
      copySnapshot() {
        throw new Error("should not reach copySnapshot on 0500 folder");
      },
    } as unknown as Store;
    const samples: SpanSample[] = [];
    let now = Date.parse("2026-11-24T00:00:00.000Z");
    const clock: JobClock = {
      now: () => now,
      sleep: () => Effect.void,
    };
    const daily = dailySnapshots(
      store,
      (sample) => {
        samples.push(sample);
      },
      clock,
    );
    const delay = daily.tick();
    expect(delay).toBe(failureCollapseMs);
    expect(samples).toHaveLength(1);
    const [sample] = samples;
    expect(sample).toMatchObject({
      stage: "job",
      outcome: "failed",
      metadata: { operation: "snapshots", error: "storage" },
    });
    expect(sample?.metadata).toEqual({
      operation: "snapshots",
      error: "storage",
    });
    expect(Object.keys(sample?.metadata ?? {}).sort()).toEqual([
      "error",
      "operation",
    ]);
    expect(JSON.stringify(sample)).not.toContain(scratch.path);
    expect(JSON.stringify(sample)).not.toContain("Expected a private");
    now += delay;
  } finally {
    if ((lstatSync(snapshots).mode & 0o7777) !== 0o700) {
      closeFolderToOthers(snapshots);
    }
    db.close(true);
    scratch.remove();
  }
});
