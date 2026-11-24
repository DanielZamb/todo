import { Database } from "bun:sqlite";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";

vi.mock("../src/sqlite/snapshot.ts", async () => {
  const { copyStagedSnapshotLeaseFree } = await import(
    "./fixtures/lease-free-snapshot.ts"
  );
  return { copyStagedSnapshot: copyStagedSnapshotLeaseFree };
});

import { hexKey } from "../src/attachments/purge-cleanup.ts";
import { pendingMigration } from "../src/migrations/migrate.ts";
import {
  MigrationRefusal,
  migrateLegacyStore,
  verifyMigratedStore,
} from "../src/migrator/index.ts";
import { sha256File } from "../src/migrator/staging.ts";
import { createRichC15Fixture, SAMPLE_PNG } from "./fixtures/c15-fixture.ts";

describe("M7-4 migrator (lease-free synthetic c15 user_version 7 -> rewrite v10)", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function withFixture(opts?: Parameters<typeof createRichC15Fixture>[0]) {
    const f = createRichC15Fixture(opts);
    cleanups.push(f.cleanup);
    return f;
  }

  it("migrates full c15 history, Q1..Q7 Option A rules, 3-way rebuild, baseline snapshot, and source SHA invariance", () => {
    const f = withFixture();
    const receipt = migrateLegacyStore({
      sourcePath: f.sourceDbPath,
      targetPath: f.targetDbPath,
      now: () => Date.parse("2026-11-24T12:00:00.000Z"),
    });

    expect(receipt.mode).toBe("migrate");
    expect(receipt.source.unchanged).toBe(true);
    expect(receipt.source.db_pre_sha256).toBe(receipt.source.db_post_sha256);
    expect(receipt.target.schema_version).toBe(10);
    expect(receipt.target.application_id).toBe(0x544f444f);
    expect(receipt.target.public_generation).toBe("gen-c15-restored");
    expect(receipt.op_log.total).toBe(34);
    expect(receipt.op_log.max_seq).toBe(35);
    expect(receipt.op_log.actor_kind_backfill).toBe("unknown");
    expect(receipt.profiles).toEqual({ total: 3, live: 2, deleted: 1 });
    expect(receipt.auth).toEqual({
      has_owner: true,
      tokens_migrated: 3,
      sessions_omitted: 1,
    });
    expect(receipt.projections.attachment_cleanup_rows).toBe(0);
    expect(receipt.purged.db_count).toBe(1);
    expect(receipt.purged.journal_count).toBe(1);
    expect(receipt.attachments.copied_count).toBe(4);
    expect(receipt.attachments.missing_active_count).toBe(0);
    expect(receipt.attachments.missing_historical_count).toBe(0);
    expect(receipt.attachments.orphaned_skipped_count).toBe(1);
    expect(
      receipt.attachments.unmanaged_or_link_preserved,
    ).toBeGreaterThanOrEqual(2);
    expect(receipt.baseline_snapshot?.reason).toBe("post-migration");
    expect(receipt.baseline_snapshot?.schema_version).toBe(10);
    expect(receipt.verified).toEqual({
      source_integrity: true,
      three_way_rebuild_match: true,
      task_history_match: true,
      purge_redaction_complete: true,
      pending_migration_none: true,
    });

    // Verify raw c15 snapshots were NOT copied to target; only purged.json + "post-migration" snapshot exist
    const targetSnapshots = readdirSync(join(f.targetDir, "snapshots")).sort();
    expect(targetSnapshots).not.toContain(`${f.legacySnapId}.sqlite`);
    expect(targetSnapshots).not.toContain(`${f.legacySnapId}.json`);
    expect(targetSnapshots).toContain("purged.json");
    expect(targetSnapshots).toContain(
      `${receipt.baseline_snapshot?.id}.sqlite`,
    );
    expect(targetSnapshots).toContain(`${receipt.baseline_snapshot?.id}.json`);

    // Verify purged & orphaned attachments are absent on target disk, while moved task keeps p1 hex dir
    expect(
      existsSync(
        join(f.targetAttachmentsDir, hexKey("p1"), hexKey("t_purged")),
      ),
    ).toBe(false);
    expect(
      existsSync(
        join(f.targetAttachmentsDir, hexKey("p1"), hexKey("t_orphan")),
      ),
    ).toBe(false);
    expect(
      existsSync(
        join(
          f.targetAttachmentsDir,
          hexKey("p1"),
          hexKey("t_moved"),
          `${hexKey("att-gif")}.gif`,
        ),
      ),
    ).toBe(true);

    // Inspect target tasks payload (Q4 relocated paths + { version } without entity_version/row_version)
    const db = new Database(`file://${encodeURI(f.targetDbPath)}?immutable=1`, {
      readonly: true,
      strict: true,
    });
    try {
      expect(pendingMigration(db)).toBeUndefined();
      const t1Row = db
        .query<{ payload: string; version: number }, []>(
          "SELECT payload, version FROM tasks WHERE id = 't1'",
        )
        .get();
      expect(t1Row).not.toBeNull();
      const t1 = JSON.parse(t1Row?.payload ?? "{}") as Record<string, unknown>;
      expect(t1Row?.version).toBe(5);
      expect(t1.version).toBe(5);
      expect("row_version" in t1).toBe(false);
      expect("entity_version" in t1).toBe(false);
      expect((t1.attachments as Array<{ path?: string }>)[0]?.path).toBe(
        join(
          f.targetAttachmentsDir,
          hexKey("p1"),
          hexKey("t1"),
          `${hexKey("att-png")}.png`,
        ),
      );
      // Unmanaged link and file path stayed verbatim
      expect((t1.attachments as Array<{ path?: string }>)[3]?.path).toBe(
        "/var/tmp/unmanaged-note.txt",
      );

      // series retains entity_version + row_version + explicit profile_id
      const seriesRow = db
        .query<{ profile_id: string; version: number; payload: string }, []>(
          "SELECT profile_id, version, payload FROM series WHERE id = 'legacy-series:t1'",
        )
        .get();
      expect(seriesRow?.profile_id).toBe("p1");
      expect(seriesRow?.version).toBe(1);
      expect(JSON.parse(seriesRow?.payload ?? "{}").row_version).toBe(1);

      // Verify independent verifyMigratedStore agrees 100%
      const verified = verifyMigratedStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
      });
      expect(verified.mode).toBe("verify_only");
      expect(verified.op_log.canonical_sha256).toBe(
        receipt.op_log.canonical_sha256,
      );
      expect(verified.baseline_snapshot?.id).toBe(
        receipt.baseline_snapshot?.id,
      );
    } finally {
      db.close(true);
    }
  });

  it("folds dirty uncheckpointed c15 -wal frames in staging without mutating source -wal or source db", () => {
    const f = withFixture({ leaveUncheckpointedWal: true });
    const walPath = `${f.sourceDbPath}-wal`;
    expect(existsSync(walPath)).toBe(true);
    const walBefore = sha256File(walPath);
    const dbBefore = sha256File(f.sourceDbPath);

    const receipt = migrateLegacyStore({
      sourcePath: f.sourceDbPath,
      targetPath: f.targetDbPath,
    });

    expect(receipt.source.wal_pre_sha256).toBe(walBefore.sha256);
    expect(receipt.source.wal_post_sha256).toBe(walBefore.sha256);
    expect(receipt.source.db_post_sha256).toBe(dbBefore.sha256);
    expect(sha256File(walPath).sha256).toBe(walBefore.sha256);
    expect(sha256File(f.sourceDbPath).sha256).toBe(dbBefore.sha256);

    const db = new Database(`file://${encodeURI(f.targetDbPath)}?immutable=1`, {
      readonly: true,
      strict: true,
    });
    try {
      const walTask = db
        .query<{ payload: string }, []>(
          "SELECT payload FROM tasks WHERE id = 't_wal_only'",
        )
        .get();
      expect(walTask).not.toBeNull();
      expect(JSON.parse(walTask?.payload ?? "{}").title).toBe(
        "Uncheckpointed WAL task",
      );
    } finally {
      db.close(true);
    }
  });

  it("aborts cleanly with exitCode 2 if source is modified mid-copy", () => {
    const f = withFixture();
    let caught: unknown;
    try {
      migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
        hooks: {
          afterSourceCopy() {
            writeFileSync(
              `${f.sourceDbPath}-wal`,
              Buffer.from("dirty-wal-append"),
            );
          },
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MigrationRefusal);
    expect((caught as MigrationRefusal).code).toBe(
      "source_modified_concurrently",
    );
    expect((caught as MigrationRefusal).exitCode).toBe(2);
    expect(existsSync(f.targetDir)).toBe(false);
  });

  it("heals unredacted tasks named in source purged.json during migration and passes verify-only", () => {
    const f = withFixture({ extraUnredactedInPurgedJson: true });
    const receipt = migrateLegacyStore({
      sourcePath: f.sourceDbPath,
      targetPath: f.targetDbPath,
    });
    expect(receipt.purged.healed_from_journal).toEqual(["t_heal_purge"]);
    expect(receipt.purged.db_count).toBe(2);

    const db = new Database(`file://${encodeURI(f.targetDbPath)}?immutable=1`, {
      readonly: true,
      strict: true,
    });
    try {
      expect(
        db.query("SELECT 1 FROM tasks WHERE id = 't_heal_purge'").get(),
      ).toBeNull();
      expect(
        db.query("SELECT 1 FROM purged_tasks WHERE id = 't_heal_purge'").get(),
      ).not.toBeNull();
    } finally {
      db.close(true);
    }

    const verified = verifyMigratedStore({
      sourcePath: f.sourceDbPath,
      targetPath: f.targetDbPath,
    });
    expect(verified.purged.healed_from_journal).toEqual(["t_heal_purge"]);
  });

  it("supports --dry-run creating zero target files while auditing everything", () => {
    const f = withFixture();
    const receipt = migrateLegacyStore({
      sourcePath: f.sourceDbPath,
      targetPath: f.targetDbPath,
      dryRun: true,
    });
    expect(receipt.mode).toBe("dry_run");
    expect(receipt.target.sha256).toBeNull();
    expect(receipt.baseline_snapshot).toBeNull();
    expect(receipt.attachments.copied_count).toBe(4);
    expect(existsSync(f.targetDir)).toBe(false);
  });

  it("refuses active missing image by default (exit 1), allows with --allow-missing-attachments, and only warns on missing historical image", () => {
    // Case A: missing historical-only image (att-webp-old) -> warns & succeeds by default
    const fHist = withFixture();
    unlinkSync(
      join(
        fHist.sourceAttachmentsDir,
        hexKey("p1"),
        hexKey("t1"),
        `${hexKey("att-webp-old")}.webp`,
      ),
    );
    const histReceipt = migrateLegacyStore({
      sourcePath: fHist.sourceDbPath,
      targetPath: fHist.targetDbPath,
    });
    expect(histReceipt.attachments.missing_historical_count).toBe(1);
    expect(histReceipt.attachments.missing_active_count).toBe(0);
    expect(
      histReceipt.warnings.some((w) => w.includes("historical task")),
    ).toBe(true);

    // Case B: missing active image (att-png) -> refuses exit 1 by default
    const fActive = withFixture();
    unlinkSync(
      join(
        fActive.sourceAttachmentsDir,
        hexKey("p1"),
        hexKey("t1"),
        `${hexKey("att-png")}.png`,
      ),
    );
    let caught: unknown;
    try {
      migrateLegacyStore({
        sourcePath: fActive.sourceDbPath,
        targetPath: fActive.targetDbPath,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MigrationRefusal);
    expect((caught as MigrationRefusal).code).toBe("missing_attachment");
    expect((caught as MigrationRefusal).exitCode).toBe(1);
    expect(existsSync(fActive.targetDir)).toBe(false);

    // Case C: --allow-missing-attachments overrides active missing failure
    const allowedReceipt = migrateLegacyStore({
      sourcePath: fActive.sourceDbPath,
      targetPath: fActive.targetDbPath,
      allowMissingAttachments: true,
    });
    expect(allowedReceipt.attachments.missing_active_count).toBe(1);
    expect(allowedReceipt.attachments.copied_count).toBe(3);
  });

  it("refuses non-empty target artifacts fail-closed (db, .owner, snapshots, non-empty attachments)", () => {
    const f = withFixture();
    mkdirSync(f.targetDir, { mode: 0o700 });
    writeFileSync(f.targetDbPath, "occupied", { mode: 0o600 });
    expect(() =>
      migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
      }),
    ).toThrow(MigrationRefusal);
    unlinkSync(f.targetDbPath);

    // Non-empty attachments dir
    mkdirSync(f.targetAttachmentsDir, { mode: 0o700 });
    writeFileSync(join(f.targetAttachmentsDir, "stray"), "x", { mode: 0o600 });
    let err: unknown;
    try {
      migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
      });
    } catch (e) {
      err = e;
    }
    expect((err as MigrationRefusal).code).toBe("target_not_empty");
    expect((err as MigrationRefusal).exitCode).toBe(2);
  });

  it("rolls back all published attachments, purged.json, baseline snapshot, and staging dir on pre-commit fault", () => {
    const f = withFixture();
    expect(() =>
      migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
        hooks: {
          beforePublishTargetDb() {
            throw new Error("Simulated ENOSPC before target.db rename");
          },
        },
      }),
    ).toThrow("Simulated ENOSPC");

    expect(existsSync(f.targetDbPath)).toBe(false);
    expect(existsSync(f.targetAttachmentsDir)).toBe(false);
    expect(existsSync(f.targetDir)).toBe(false);
  });

  it("catches projection drift in staged target via 3-way rebuild verifier and rolls back", () => {
    const f = withFixture();
    let caught: unknown;
    try {
      migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
        hooks: {
          afterStageBuilt(stagedPath) {
            const db = new Database(stagedPath, {
              readwrite: true,
              strict: true,
            });
            if ("function" in db && typeof db.function === "function") {
              db.function("domain_write_allowed", () => 1);
            }
            db.exec(
              "UPDATE tasks SET payload = json_set(payload, '$.title', 'CORRUPTED') WHERE id = 't1'",
            );
            db.close(true);
          },
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MigrationRefusal);
    expect((caught as MigrationRefusal).code).toBe("verification_failed");
    expect((caught as MigrationRefusal).exitCode).toBe(1);
    expect(existsSync(f.targetDbPath)).toBe(false);
    expect(existsSync(f.targetDir)).toBe(false);
  });

  it("refuses damaged purged.json, invalid application_id, wrong user_version, symlinks, and relative paths", () => {
    const f = withFixture();
    writeFileSync(join(f.sourceSnapshotsDir, "purged.json"), "{broken", {
      mode: 0o600,
    });
    let err: unknown;
    try {
      migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
      });
    } catch (e) {
      err = e;
    }
    expect((err as MigrationRefusal).code).toBe("source_invalid");
    expect((err as MigrationRefusal).exitCode).toBe(2);

    // Fix purged.json, test symlinks & bad application_id
    writeFileSync(join(f.sourceSnapshotsDir, "purged.json"), '["t_purged"]', {
      mode: 0o600,
    });
    const linkSrc = join(f.scratchRoot, "link.db");
    symlinkSync(f.sourceDbPath, linkSrc);
    expect(() =>
      migrateLegacyStore({ sourcePath: linkSrc, targetPath: f.targetDbPath }),
    ).toThrow(MigrationRefusal);

    // Relative path refused
    expect(() =>
      migrateLegacyStore({
        sourcePath: "relative/todo.db",
        targetPath: f.targetDbPath,
      }),
    ).toThrow(MigrationRefusal);

    // Bad user_version & application_id refused
    const db = new Database(f.sourceDbPath, { readwrite: true, strict: true });
    db.exec("PRAGMA user_version = 6;");
    db.close(true);
    chmodSync(f.sourceDbPath, 0o600);
    let versionErr: unknown;
    try {
      migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
      });
    } catch (e) {
      versionErr = e;
    }
    expect((versionErr as MigrationRefusal).code).toBe("source_invalid");
    expect((versionErr as MigrationRefusal).message).toContain(
      "user_version = 7",
    );

    const appDb = new Database(f.sourceDbPath, {
      readwrite: true,
      strict: true,
    });
    appDb.exec("PRAGMA user_version = 7; PRAGMA application_id = 1414480975;");
    appDb.close(true);
    chmodSync(f.sourceDbPath, 0o600);
    let appIdErr: unknown;
    try {
      migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
      });
    } catch (e) {
      appIdErr = e;
    }
    expect((appIdErr as MigrationRefusal).code).toBe("source_invalid");
    expect((appIdErr as MigrationRefusal).exitCode).toBe(2);
    expect((appIdErr as MigrationRefusal).message).toContain(
      "application_id = 0",
    );

    // Source PNG bytes still intact
    expect(
      readFileSync(
        join(
          f.sourceAttachmentsDir,
          hexKey("p1"),
          hexKey("t1"),
          `${hexKey("att-png")}.png`,
        ),
      ),
    ).toEqual(SAMPLE_PNG);
  });
});
