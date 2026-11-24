import { Database } from "bun:sqlite";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { publishOwnerSnapshot } from "../src/sqlite/owner-snapshot.ts";
import { copyStagedSnapshot } from "../src/sqlite/snapshot.ts";

const { faultState } = vi.hoisted(() => ({
  faultState: {
    failOpenMaintenance: null as Error | null,
    failManifestRename: null as Error | null,
    failUnlinkError: null as Error | null,
    unlinkMatch: null as string | null,
  },
}));

vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  return {
    ...actual,
    renameSync(
      from: Parameters<typeof actual.renameSync>[0],
      to: Parameters<typeof actual.renameSync>[1],
    ) {
      if (faultState.failManifestRename && String(from).endsWith(".json.tmp")) {
        throw faultState.failManifestRename;
      }
      return actual.renameSync(from, to);
    },
    unlinkSync(path: Parameters<typeof actual.unlinkSync>[0]) {
      if (
        faultState.failUnlinkError &&
        faultState.unlinkMatch &&
        String(path).startsWith(faultState.unlinkMatch)
      ) {
        throw faultState.failUnlinkError;
      }
      return actual.unlinkSync(path);
    },
  };
});

vi.mock("../src/sqlite/connections.ts", async () => {
  const actual = await vi.importActual<
    typeof import("../src/sqlite/connections.ts")
  >("../src/sqlite/connections.ts");
  return {
    ...actual,
    openMaintenance(path: string) {
      if (faultState.failOpenMaintenance) {
        throw faultState.failOpenMaintenance;
      }
      return actual.openMaintenance(path);
    },
  };
});

function captureThrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected call to throw");
}

function resetFaults() {
  faultState.failOpenMaintenance = null;
  faultState.failManifestRename = null;
  faultState.failUnlinkError = null;
  faultState.unlinkMatch = null;
}

it("preserves the underlying error as cause on copyStagedSnapshot cleanup AggregateError", () => {
  const scratch = createScratchDirectory("p3-copy-fault-");
  const diskFull = Object.assign(new Error("disk full"), { code: "ENOSPC" });
  const unlinkFailed = Object.assign(new Error("unlink failed"), {
    code: "EIO",
  });
  try {
    const source = join(scratch.path, "source.db");
    const destination = join(scratch.path, "copy.sqlite");
    writeFileSync(source, "source", { mode: 0o600 });

    faultState.failOpenMaintenance = diskFull;
    faultState.failUnlinkError = unlinkFailed;
    faultState.unlinkMatch = scratch.path;

    const thrown = captureThrown(() => copyStagedSnapshot(source, destination));
    expect(thrown).toBeInstanceOf(AggregateError);
    const aggregate = thrown as AggregateError & { cause?: unknown };
    expect(aggregate.message).toBe("Snapshot copy and cleanup failed");
    expect(aggregate.cause).toBe(diskFull);
    expect(aggregate.errors).toEqual([diskFull, unlinkFailed]);
  } finally {
    resetFaults();
    scratch.remove();
  }
});

it("preserves the underlying error as cause on publishOwnerSnapshot cleanup AggregateError", () => {
  const scratch = createScratchDirectory("p3-publish-fault-");
  const diskFull = Object.assign(new Error("manifest rename disk full"), {
    code: "ENOSPC",
  });
  const unlinkFailed = Object.assign(new Error("cleanup unlink failed"), {
    code: "EIO",
  });
  try {
    const snapshots = join(scratch.path, "snapshots");
    mkdirSync(snapshots, { mode: 0o700 });
    const databasePath = join(scratch.path, "todo.db");

    faultState.failManifestRename = diskFull;
    faultState.failUnlinkError = unlinkFailed;
    faultState.unlinkMatch = snapshots;

    const thrown = captureThrown(() =>
      publishOwnerSnapshot({
        databasePath,
        reason: "daily",
        now: () => Date.parse("2026-11-24T00:00:00.000Z"),
        copy(staged) {
          const db = new Database(staged);
          try {
            db.exec(`
              CREATE TABLE profiles (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL) STRICT;
              CREATE TABLE op_log (seq INTEGER PRIMARY KEY AUTOINCREMENT) STRICT;
            `);
          } finally {
            db.close(true);
          }
          chmodSync(staged, 0o600);
        },
      }),
    );

    expect(thrown).toBeInstanceOf(AggregateError);
    const aggregate = thrown as AggregateError & { cause?: unknown };
    expect(aggregate.message).toBe("Snapshot publication and cleanup failed");
    expect(aggregate.cause).toBe(diskFull);
    expect(aggregate.errors[0]).toBe(diskFull);
    expect(aggregate.errors.length).toBeGreaterThan(1);
  } finally {
    resetFaults();
    scratch.remove();
  }
});
