import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_STORAGE_TEST_BINARY;
const engine = {
  version: "3.54.1",
  sourceId:
    "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
};
const emptyCut = { marker: { generation: 1, seq: 0 }, value: [{ count: 0 }] };
const owned = "Another Todo server owns this database";

const capture = (
  label: string,
  stdout: string,
  stderr: string,
  status: number | null,
  signal: string | null,
) => {
  if (process.env.TODO_STORAGE_TEST_VERBOSE)
    console.log({ label, status, signal, stdout, stderr });
};

// The fixture is compiled beside the Engine sidecar and run under the §5 profile.
describe.skipIf(!binary)("packaged SQLite storage", () => {
  let scratch: ReturnType<typeof createScratchDirectory>;
  let db: string;
  let snapshot: string;
  beforeEach(() => {
    scratch = createScratchDirectory("todo-store-runtime-");
    db = join(scratch.path, "todo.db");
    snapshot = join(scratch.path, "staged.db");
  });
  afterEach(() => {
    scratch?.remove();
  });

  function run(command: string, source = db, target = snapshot) {
    if (!binary) throw new Error("Set TODO_STORAGE_TEST_BINARY");
    const result = spawnSync(binary, [command, source, target], {
      cwd: scratch.path,
      encoding: "utf8",
      timeout: 50_000,
    });
    capture(
      command,
      result.stdout,
      result.stderr,
      result.status,
      result.signal,
    );
    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    return result;
  }
  function result(command: string, path = db) {
    const runResult = run(command, path);
    expect(runResult.stderr).toBe("");
    expect(runResult.status).toBe(0);
    const output: unknown = JSON.parse(runResult.stdout);
    return output;
  }
  function fails(path: string, reason: string) {
    const refused = run("open", path);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain(reason);
  }

  it("opens and reopens with the migrated schema on the packaged Engine", () => {
    expect(result("open")).toEqual({ engine, cut: emptyCut });
    expect(result("open")).toEqual({ engine, cut: emptyCut });
  });

  it("reuses only a verified Engine identity", () => {
    expect(result("already-verified")).toEqual({
      first: engine,
      same: true,
      frozen: true,
    });
  });

  it("refuses a prematurely opened Engine before taking ownership", () => {
    expect(result("engine-opened-early")).toEqual({
      message: expect.stringMatching(/SQLite already loaded/i),
      lockCreated: false,
      dbCreated: false,
    });
  });

  it("pins the Writer and read-only reader flags and creates private files", () => {
    expect(result("layout")).toEqual({
      writerFlags: ["wal", 2, 1, 50, 1000, 0, 0],
      readerFlags: ["wal", 2, 1, 50, 1000, 0, 1],
      readonly: "attempt to write a readonly database",
      files: [384, 384, 384, 384],
    });
  });

  it("refuses hard-linked databases and symlinked files or sidecars", () => {
    writeFileSync(db, "", { mode: 0o600 });
    const hardLink = join(scratch.path, "hard.db");
    linkSync(db, hardLink);
    fails(db, "Expected a single-link regular 0600 file");
    rmSync(hardLink);
    const symlink = join(scratch.path, "link.db");
    symlinkSync(db, symlink);
    fails(symlink, "Expected a single-link regular 0600 file");
    symlinkSync(db, `${db}-wal`);
    fails(db, "Expected a single-link regular 0600 file");
  });

  it("reserves the credential directory name before creating database files", () => {
    const reason = "Expected a regular database or Snapshot path";
    const absentParent = join(scratch.path, "new");
    for (const name of ["todo.db.credentials", "todo.db.CREDENTIALS"]) {
      fails(join(absentParent, name), reason);
      expect(existsSync(absentParent)).toBe(false);
    }

    const credentials = `${db}.credentials`;
    mkdirSync(credentials, { mode: 0o700 });
    const marker = join(credentials, "marker");
    writeFileSync(marker, "preserve", { mode: 0o600 });
    fails(credentials, reason);
    expect(readFileSync(marker, "utf8")).toBe("preserve");
    expect(readdirSync(scratch.path)).toEqual(["todo.db.credentials"]);

    expect(result("open", `${credentials}.db`)).toEqual({
      engine,
      cut: emptyCut,
    });
  });

  it("refuses a shared directory and an overpermissive file", () => {
    chmodSync(scratch.path, 0o755);
    fails(db, "Expected a private 0700 directory");
    chmodSync(scratch.path, 0o700);
    writeFileSync(db, "", { mode: 0o644 });
    fails(db, "Expected a single-link regular 0600 file");
  });

  it("refuses a second store in the same process", () => {
    expect(result("same-process")).toEqual({
      second: owned,
      active: emptyCut,
      reopened: emptyCut,
    });
  });

  for (const finish of ["scope close", "process death"]) {
    it(`blocks another process and reacquires after ${finish}`, async () => {
      if (!binary) throw new Error("Set TODO_STORAGE_TEST_BINARY");
      const holder = spawn(binary, ["hold", db], {
        cwd: scratch.path,
        stdio: "pipe",
      });
      let stdout = "";
      let stderr = "";
      holder.stdout.setEncoding("utf8");
      holder.stdout.on("data", (part: string) => {
        stdout += part;
      });
      holder.stderr.on("data", (part: Buffer) => {
        stderr += part.toString();
      });
      const ended = once(holder, "close");
      try {
        await Promise.race([once(holder.stdout, "data"), ended]);
        expect(stdout).toBe("held\n");
        const alias = join(scratch.path, "alias");
        symlinkSync(scratch.path, alias);
        fails(join(alias, "todo.db"), owned);
        const other = join(scratch.path, "other", "todo.db");
        mkdirSync(dirname(other), { mode: 0o700 });
        expect(result("open", other)).toEqual({ engine, cut: emptyCut });
        if (finish === "process death") holder.kill("SIGKILL");
        else holder.stdin.end();
        const [status, signal] = await ended;
        capture(finish, stdout, stderr, status, signal);
        expect(stderr).toBe("");
        if (finish === "scope close") {
          expect([status, signal, stdout]).toEqual([
            0,
            null,
            'held\n"released"\n',
          ]);
        } else {
          expect([status, signal, stdout]).toEqual([null, "SIGKILL", "held\n"]);
        }
        expect(result("open")).toEqual({
          engine,
          cut: { marker: { generation: 1, seq: 1 }, value: [{ count: 1 }] },
        });
      } finally {
        if (holder.exitCode === null && holder.signalCode === null)
          holder.kill("SIGKILL");
        await ended;
      }
    }, 60_000);
  }

  it("rolls back failed writes and records monotone Operation log rows", () => {
    expect(result("log")).toEqual({
      failed: "fixture rolled back",
      afterFailure: emptyCut,
      cut: {
        marker: { generation: 1, seq: 2 },
        value: [
          { seq: 1, outcome: "committed", reason: null },
          { seq: 2, outcome: "rejected", reason: "conflict" },
        ],
      },
      invalidJson: "CHECK constraint failed: json_valid(event)",
      invalidReason: expect.stringContaining("CHECK constraint failed"),
      invalidProfile: "FOREIGN KEY constraint failed",
      update: "op_log is append-only",
      delete: "op_log is append-only",
      replace: "op_log is append-only",
    });
  });

  it("guards insertions outside the Writer lease", () => {
    expect(result("guard")).toEqual([
      "domain writes only",
      "domain writes only",
    ]);
  });

  it("checks pending Purge cleanup with one read and no write when it opens an empty Store", () => {
    expect(
      (
        result("open-phases") as {
          operation: string;
          stage: string;
          outcome: string;
          metadata: unknown;
        }[]
      ).map(({ operation, stage, outcome, metadata }) => ({
        operation,
        stage,
        outcome,
        metadata,
      })),
    ).toEqual(
      ["wal.queue", "wal.begin", "wal.body", "wal.commit"].map((stage) => ({
        operation: "read",
        stage,
        outcome: "completed",
        metadata: { busy_count: 0 },
      })),
    );
  });

  it("reports a busy Writer BEGIN without starting a body", () => {
    expect(result("busy")).toMatchObject({
      denied: "database is locked",
      cut: { marker: { generation: 1, seq: 1 }, value: [{ count: 1 }] },
      firstPhases: [
        {
          operation: "write",
          stage: "wal.queue",
          outcome: "completed",
          metadata: { busy_count: 0 },
        },
        {
          operation: "write",
          stage: "wal.begin",
          outcome: "failed",
          metadata: { busy_count: 1 },
        },
        {
          operation: "write",
          stage: "wal.queue",
          outcome: "completed",
          metadata: { busy_count: 0 },
        },
      ],
    });
  });

  it("revokes escaped lease methods, rejects thenables, and isolates observer failures", () => {
    expect(result("lease")).toMatchObject({
      escaped: ["SQLite lease has ended", "SQLite lease has ended"],
      escapedDuringNextLease: [
        "SQLite lease has ended",
        "SQLite lease has ended",
      ],
      promises: Array(3).fill("SQLite lease callback must be synchronous"),
      secondReader: "SQLite reader is already leased",
      nestedWrite: "SQLite Writer is already leased",
      controlSql: "Statement is outside the SQLite lease contract",
      trailingSql: "fixture stopped after one statement",
      afterFailure: emptyCut,
      closed: ["SQLite store scope has ended", "SQLite store scope has ended"],
      samples: expect.arrayContaining([
        expect.objectContaining({
          operation: "write",
          engine,
          stage: "wal.rollback",
          metadata: { busy_count: 0 },
        }),
      ]),
    });
  });

  it("keeps one Read cut across a commit and copies committed WAL pages", () => {
    expect(result("read-and-copy")).toMatchObject({
      pinned: {
        marker: { generation: 1, seq: 1 },
        value: {
          before: [{ count: 1 }],
          after: [{ count: 1 }],
          checkpoint: {
            mode: "PASSIVE",
            result: "ok",
            backlog_frames: 3,
            oldest_read_lease_ms: expect.any(Number),
          },
        },
      },
      next: { marker: { generation: 1, seq: 2 }, value: [{ count: 2 }] },
      snapshot: [{ count: 2 }],
      snapshotMode: 384,
      deliveredWhileReaderHeld: 0,
      restart: {
        mode: "RESTART",
        result: "ok",
        backlog_frames: 0,
        oldest_read_lease_ms: null,
      },
      truncate: {
        mode: "TRUNCATE",
        log_frames: 0,
        checkpointed_frames: 0,
        backlog_frames: 0,
        wal_bytes: 0,
      },
      samples: expect.arrayContaining([
        expect.objectContaining({ operation: "snapshot", stage: "wal.body" }),
        expect.objectContaining({ operation: "read", stage: "wal.begin" }),
        expect.objectContaining({ operation: "write", stage: "wal.commit" }),
      ]),
    });
    const digest = (path: string) =>
      createHash("sha256").update(readFileSync(path)).digest("hex");
    const before = digest(snapshot);
    expect(run("read-and-copy").status).toBe(1);
    expect(digest(snapshot)).toBe(before);
    expect(result("open")).toMatchObject({
      cut: { marker: { generation: 1, seq: 4 }, value: [{ count: 4 }] },
    });
  });

  it("refuses writes and Snapshot copies at the physical limit and recovers", () => {
    expect(result("pressure")).toMatchObject({
      cut: {
        marker: { generation: 1, seq: 1 },
        value: {
          checkpoint: {
            mode: "PASSIVE",
            result: "ok",
            log_frames: 20,
            checkpointed_frames: 0,
            backlog_frames: 20,
            wal_bytes: 82432,
          },
          write: "SQLite WAL reached the 32768-byte admission limit",
          copy: "SQLite WAL reached the 32768-byte admission limit",
          created: false,
        },
      },
      rows: { marker: { generation: 1, seq: 3 }, value: [{ count: 3 }] },
      recoveredSnapshot: true,
      samples: expect.arrayContaining([
        expect.objectContaining({
          operation: "write",
          stage: "wal.checkpoint",
          metadata: expect.objectContaining({
            mode: "TRUNCATE",
            result: "ok",
            wal_bytes: 0,
          }),
        }),
      ]),
    });
  });

  it("refuses an unknown schema version and leaves the original contents", () => {
    expect(result("newer-schema")).toEqual({
      rejected: "Unsupported database schema version: 99",
      data: [{ value: "kept" }],
      version: { user_version: 99 },
      mode: { journal_mode: "delete" },
    });
  });

  it("refuses a preexisting unversioned schema", () => {
    expect(result("foreign-schema")).toEqual({
      rejected: "Unrecognized database schema",
      data: [{ value: "kept" }],
      version: { user_version: 0 },
      mode: { journal_mode: "delete" },
    });
  });

  it("refuses an unrelated database stamped with the current schema version", () => {
    expect(result("foreign-current-version")).toEqual({
      rejected: "Unrecognized database schema",
      data: [{ value: "kept" }],
      version: { user_version: 1 },
      mode: { journal_mode: "delete" },
    });
  });
});
