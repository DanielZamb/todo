import { afterEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";

vi.mock("../../../packages/store/src/sqlite/snapshot.ts", async () => {
  const { copyStagedSnapshotLeaseFree } = await import(
    "../../../packages/store/test/fixtures/lease-free-snapshot.ts"
  );
  return { copyStagedSnapshot: copyStagedSnapshotLeaseFree };
});

import { createRichC15Fixture } from "../../../packages/store/test/fixtures/c15-fixture.ts";
import { executeMigrate, parseMigrateArgs } from "../src/migrate.ts";

const mockEngine = () => ({
  engine: { version: "3.54.1", sourceId: "mock" },
  engineSpan: null,
});

describe("todo-server migrate CLI (lease-free)", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it("validates flags and enforces explicit absolute --source and --target before loading engine", () => {
    expect(parseMigrateArgs([]).kind).toBe("error");
    expect(
      parseMigrateArgs(["--source", "rel.db", "--target", "/abs/t.db"]).kind,
    ).toBe("error");
    expect(
      parseMigrateArgs(["--source", "/abs/s.db", "--target", "rel.db"]).kind,
    ).toBe("error");
    expect(
      parseMigrateArgs([
        "--source",
        "/abs/s.db",
        "--target",
        "/abs/t.db",
        "--dry-run",
        "--verify-only",
      ]).kind,
    ).toBe("error");
    expect(
      parseMigrateArgs([
        "--source",
        "/abs/s.db",
        "--target",
        "/abs/t.db",
        "--unknown-flag",
      ]).kind,
    ).toBe("error");

    let engineCalled = false;
    const res = executeMigrate(
      ["--source", "relative.db", "--target", "/abs/t.db"],
      {
        initEngine: () => {
          engineCalled = true;
          return mockEngine();
        },
      },
    );
    expect(engineCalled).toBe(false);
    expect(res.exitCode).toBe(2);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain("todo-server:");
  });

  it("exits 78 when packaged SQLite engine fails to initialize", () => {
    const res = executeMigrate(
      ["--source", "/abs/source.db", "--target", "/abs/target.db"],
      {
        initEngine: () => {
          throw new Error("SQLite Engine sidecar missing");
        },
      },
    );
    expect(res.exitCode).toBe(78);
    expect(res.stderr).toContain("sidecar missing");
  });

  it("runs --dry-run, real migrate --json, and --verify-only end-to-end", () => {
    const f = createRichC15Fixture();
    cleanups.push(f.cleanup);

    const dry = executeMigrate(
      ["--source", f.sourceDbPath, "--target", f.targetDbPath, "--dry-run"],
      { initEngine: mockEngine },
    );
    expect(dry.exitCode).toBe(0);
    expect(dry.stderr).toBe("");
    expect(dry.stdout).toContain("Dry-run audit complete (schema v10)");

    const migrated = executeMigrate(
      ["--source", f.sourceDbPath, "--target", f.targetDbPath, "--json"],
      { initEngine: mockEngine },
    );
    expect(migrated.exitCode).toBe(0);
    expect(migrated.stderr).toBe("");
    const receipt = JSON.parse(migrated.stdout) as Record<string, unknown>;
    expect(receipt.mode).toBe("migrate");
    expect((receipt.source as { unchanged: boolean }).unchanged).toBe(true);

    const verified = executeMigrate(
      [
        "--source",
        f.sourceDbPath,
        "--target",
        f.targetDbPath,
        "--verify-only",
        "--json",
      ],
      { initEngine: mockEngine },
    );
    expect(verified.exitCode).toBe(0);
    expect(JSON.parse(verified.stdout).mode).toBe("verify_only");

    // Re-running migration on populated target refuses fail-closed with exit 2
    const retry = executeMigrate(
      ["--source", f.sourceDbPath, "--target", f.targetDbPath],
      { initEngine: mockEngine },
    );
    expect(retry.exitCode).toBe(2);
    expect(retry.stderr).toContain("Target already contains");
  });
});
