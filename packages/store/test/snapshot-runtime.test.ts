import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_SNAPSHOT_TEST_BINARY;
const isolation = process.env.TODO_SNAPSHOT_TEST_ISOLATION;
const v8 = process.env.TODO_SNAPSHOT_V8_DATABASE;
const v8Task = process.env.TODO_SNAPSHOT_V8_TASK;
const secret = "M64_V8_PRIVATE_MARKER";

// The fixture is compiled beside the Engine sidecar and run under the section 5 profile.
function run(directory: string, mode: string, ...extra: string[]) {
  if (!binary || !isolation)
    throw new Error("Set the Snapshot fixture and profile");
  const result = spawnSync(
    "/usr/bin/sandbox-exec",
    ["-f", isolation, binary, mode, directory, ...extra],
    { cwd: directory, encoding: "utf8", timeout: 60_000 },
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "{}");
}

describe.skipIf(!binary || !isolation)("packaged Snapshot Store", () => {
  it("empties the WAL before the replacement and truncates it again after COMMIT", () => {
    const scratch = createScratchDirectory("m64-store-");
    try {
      const result = run(scratch.path, "wal-order");
      expect(result.writes).toEqual([
        "wal.queue",
        "wal.checkpoint:TRUNCATE:ok:0",
        "wal.begin",
        "wal.body",
        "wal.commit",
        "wal.checkpoint:TRUNCATE:ok:0",
      ]);
      expect(result.walAfter).toBe(0);
    } finally {
      scratch.remove();
    }
  });

  it("restores a Snapshot larger than the WAL byte limit and admits the next write", () => {
    const scratch = createScratchDirectory("m64-store-");
    try {
      const result = run(scratch.path, "wal-large");
      expect(result.snapshotBytes).toBeGreaterThan(result.limit);
      expect(result.peak).toBeGreaterThan(result.limit);
      expect(result.walAfter).toBe(0);
      expect(result.quick).toEqual([["ok"]]);
      expect(result.counts).toEqual([
        { profile: "work", name: "work", before: 340, after: 300 },
      ]);
      expect(result.nextWrite).toBe("Committed");
      process.stdout.write(
        `snapshot-wal-peak ${JSON.stringify({ limit: result.limit, snapshotBytes: result.snapshotBytes, peak: result.peak })}\n`,
      );
    } finally {
      scratch.remove();
    }
  });

  it("carries a pending erasure for a Purged id across a Restore and drops one for any other id", () => {
    const scratch = createScratchDirectory("m64-store-");
    try {
      const result = run(scratch.path, "cleanup");
      expect(result).toMatchObject({
        purged: [{ id: "purged-task" }],
        queue: [],
        purgedDirectory: false,
        strayDirectory: true,
        journal: ["purged-task"],
      });
    } finally {
      scratch.remove();
    }
  });
});

describe.skipIf(!binary || !isolation || !v8 || !v8Task)(
  "packaged Snapshot Store on a schema-8 database",
  () => {
    function copyOld(scratch: string) {
      if (!v8) throw new Error("Set TODO_SNAPSHOT_V8_DATABASE");
      for (const name of [
        "todo.db",
        "todo.db.owner",
        "todo.db.cursor-key",
        "snapshots",
      ])
        cpSync(join(v8, name), join(scratch, name), { recursive: true });
      chmodSync(join(scratch, "snapshots"), 0o700);
      if (!v8Task) throw new Error("Set TODO_SNAPSHOT_V8_TASK");
      return v8Task;
    }

    it("takes a Snapshot of the old schema before it migrates, and leaves the stored Snapshots alone with no Purged id", () => {
      const scratch = createScratchDirectory("m64-store-");
      try {
        const task = copyOld(scratch.path);
        const result = run(scratch.path, "open-old", secret, task);
        expect(result.migrated).toBe(true);
        expect(result.version).toEqual([{ user_version: 9 }]);
        expect(result.purged).toEqual([]);
        expect(result.manifests).toEqual([
          {
            reason: "before import request",
            schema_version: 8,
            seq: 4,
            secret: true,
            version: 8,
          },
          {
            reason: "pre-migration",
            schema_version: 8,
            seq: 5,
            secret: true,
            version: 8,
          },
        ]);
        expect(result.liveSecret).toBe(true);
      } finally {
        scratch.remove();
      }
    });

    it("redacts the live History from the journal, then every stored Snapshot, including the pre-migration one", () => {
      const scratch = createScratchDirectory("m64-store-");
      try {
        const task = copyOld(scratch.path);
        writeFileSync(
          join(scratch.path, "snapshots", "purged.json"),
          JSON.stringify([task]),
          { mode: 0o600 },
        );
        const result = run(scratch.path, "open-old", secret, task);
        expect(result.purged).toEqual([{ id: task }]);
        expect(
          result.history.map(
            ({ kind, original }: { kind: string; original: string | null }) => [
              kind,
              original,
            ],
          ),
        ).toEqual([
          ["AuthChanged", null],
          ["AuthChanged", null],
          ["TaskHistoryRedacted", "TaskCreated"],
          ["TaskCreated", null],
          ["TaskCreated", null],
        ]);
        // Taken first, redacted last, and migrated by the redaction.
        expect(result.manifests).toEqual([
          {
            reason: "before import request",
            schema_version: 9,
            seq: 4,
            secret: false,
            version: 9,
          },
          {
            reason: "pre-migration",
            schema_version: 9,
            seq: 5,
            secret: false,
            version: 9,
          },
        ]);
        expect(result.liveSecret).toBe(false);
      } finally {
        scratch.remove();
      }
    });
  },
);
