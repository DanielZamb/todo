import { Database, constants as sqlite } from "bun:sqlite";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";

vi.mock("../src/sqlite/snapshot.ts", async () => {
  const { copyStagedSnapshotLeaseFree } = await import(
    "./fixtures/lease-free-snapshot.ts"
  );
  return { copyStagedSnapshot: copyStagedSnapshotLeaseFree };
});

import { canLinkFiles, linkFolder } from "../../../scripts/test-files.ts";
import { hexKey } from "../src/attachments/purge-cleanup.ts";
import { pendingMigration } from "../src/migrations/migrate.ts";
import {
  MigrationRefusal,
  migrateLegacyStore,
  verifyMigratedStore,
} from "../src/migrator/index.ts";
import { sha256File } from "../src/migrator/staging.ts";
import { collectHistoryOraclePairs } from "../src/migrator/verify.ts";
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
    const db = new Database(
      `${pathToFileURL(f.targetDbPath).href}?immutable=1`,
      sqlite.SQLITE_OPEN_READONLY | sqlite.SQLITE_OPEN_URI,
    );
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

    const db = new Database(
      `${pathToFileURL(f.targetDbPath).href}?immutable=1`,
      sqlite.SQLITE_OPEN_READONLY | sqlite.SQLITE_OPEN_URI,
    );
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

    const db = new Database(
      `${pathToFileURL(f.targetDbPath).href}?immutable=1`,
      sqlite.SQLITE_OPEN_READONLY | sqlite.SQLITE_OPEN_URI,
    );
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
    if (canLinkFiles) {
      symlinkSync(f.sourceDbPath, linkSrc);
      expect(() =>
        migrateLegacyStore({
          sourcePath: linkSrc,
          targetPath: f.targetDbPath,
        }),
      ).toThrow(MigrationRefusal);
    }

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

  it("canonicalizes non-existent targets under symlinked ancestors and refuses symlink-ancestor overlap", () => {
    const f = withFixture();
    const realBase = join(f.scratchRoot, "real-base");
    mkdirSync(realBase, { mode: 0o700 });
    const linkBase = join(f.scratchRoot, "link-base");
    linkFolder(realBase, linkBase);

    const symlinkedTarget = join(linkBase, "new-home", "todo.db");
    const receipt = migrateLegacyStore({
      sourcePath: f.sourceDbPath,
      targetPath: symlinkedTarget,
    });
    const canonicalBase = realpathSync(realBase);
    expect(receipt.target.path).toBe(
      join(canonicalBase, "new-home", "todo.db"),
    );
    expect(receipt.target.attachments_dir).toBe(
      join(canonicalBase, "new-home", "attachments"),
    );

    const verifiedViaLink = verifyMigratedStore({
      sourcePath: f.sourceDbPath,
      targetPath: symlinkedTarget,
    });
    expect(verifiedViaLink.target.path).toBe(receipt.target.path);

    const verifiedViaReal = verifyMigratedStore({
      sourcePath: f.sourceDbPath,
      targetPath: receipt.target.path,
    });
    expect(verifiedViaReal.target.path).toBe(receipt.target.path);

    // Symlink-ancestor overlap refusal even when nested dir does not exist yet
    const fOverlap = withFixture();
    const srcLink = join(fOverlap.scratchRoot, "src-link");
    linkFolder(fOverlap.sourceDir, srcLink);
    let overlapErr: unknown;
    try {
      migrateLegacyStore({
        sourcePath: fOverlap.sourceDbPath,
        targetPath: join(srcLink, "nested-new", "todo.db"),
      });
    } catch (error) {
      overlapErr = error;
    }
    expect(overlapErr).toBeInstanceOf(MigrationRefusal);
    expect((overlapErr as MigrationRefusal).code).toBe("invalid_args");
    expect((overlapErr as MigrationRefusal).exitCode).toBe(2);
    expect((overlapErr as MigrationRefusal).message).toContain("overlap");
  });

  it("rolls back target.db, attachments, snapshots, and custom --target-attachments parent dirs when source changes before publish", () => {
    const f = withFixture();
    const customParent = join(f.scratchRoot, "custom-att-parent");
    const customTargetAtt = join(customParent, "sub", "attachments");
    let caught: unknown;
    try {
      migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
        targetAttachmentsDir: customTargetAtt,
        hooks: {
          beforePublishTargetDb() {
            writeFileSync(
              `${f.sourceDbPath}-wal`,
              Buffer.from("concurrent-source-write-before-publish"),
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
    expect(existsSync(f.targetDbPath)).toBe(false);
    expect(existsSync(f.targetDir)).toBe(false);
    expect(existsSync(customTargetAtt)).toBe(false);
    expect(existsSync(customParent)).toBe(false);
  });

  it("heals and verifies purged.json tasks already absent from c15.tasks without TaskPurged op_log rows", () => {
    const f = withFixture();
    const src = new Database(f.sourceDbPath, { readwrite: true, strict: true });
    src
      .prepare(
        "INSERT INTO op_log(seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES (36, 'cred-tok-1', 'p1', 1, ?, 1, NULL, 'rejected', 'too_many_dependencies')",
      )
      .run(
        JSON.stringify({
          kind: "TaskAttemptRejected",
          entity_version: 1,
          occurred_at: "2026-10-08T09:00:00Z",
          attempted_kind: "DependencyAdded",
          task_id: "t_absent_heal",
          violations: [
            {
              field: "event",
              received: { dependent_id: "t_absent_heal", blocker_id: "t1" },
              code: "dependency_cycle",
            },
          ],
          details: {
            truncated: false,
            total: 120,
            witness: {
              generated_at: "2026-10-08T09:00:00Z",
              message:
                "This Task depends on 14 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer split under a few more parent Tasks.",
              code: "too_many_dependencies",
              details: {
                dependent_id: "t_absent_heal",
                count: 14,
                limit: 13,
              },
            },
          },
        }),
      );
    src.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    src.close(true);
    chmodSync(f.sourceDbPath, 0o600);
    writeFileSync(
      join(f.sourceSnapshotsDir, "purged.json"),
      JSON.stringify(["t_absent_heal", "t_purged"]),
      { mode: 0o600 },
    );

    const receipt = migrateLegacyStore({
      sourcePath: f.sourceDbPath,
      targetPath: f.targetDbPath,
    });
    expect(receipt.purged.healed_from_journal).toEqual(["t_absent_heal"]);
    expect(receipt.purged.db_count).toBe(2);

    const verified = verifyMigratedStore({
      sourcePath: f.sourceDbPath,
      targetPath: f.targetDbPath,
    });
    expect(verified.purged.healed_from_journal).toEqual(["t_absent_heal"]);
    expect(verified.verified.purge_redaction_complete).toBe(true);
  });

  it("enforces independent task_history oracle, rejects replay.tasks purge leaks, and supports # in target path", () => {
    // 1. Missing (profile, task_id) in task_history cannot evade independent oracle
    const fOracle = withFixture();
    let oracleErr: unknown;
    try {
      migrateLegacyStore({
        sourcePath: fOracle.sourceDbPath,
        targetPath: fOracle.targetDbPath,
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
              "DELETE FROM task_history WHERE profile = 'p1' AND task_id = 't1'",
            );
            db.close(true);
          },
        },
      });
    } catch (error) {
      oracleErr = error;
    }
    expect(oracleErr).toBeInstanceOf(MigrationRefusal);
    expect((oracleErr as MigrationRefusal).code).toBe("verification_failed");
    expect((oracleErr as MigrationRefusal).exitCode).toBe(1);
    expect(existsSync(fOracle.targetDir)).toBe(false);

    // Direct independent oracle candidate-pair coverage when task_history is empty
    const oracleDb = new Database(":memory:", {
      readwrite: true,
      strict: true,
    });
    try {
      oracleDb.exec(
        "CREATE TABLE task_history(profile TEXT, task_id TEXT); CREATE TABLE op_log(seq INTEGER, profile TEXT, event TEXT);",
      );
      oracleDb
        .prepare("INSERT INTO op_log(seq, profile, event) VALUES (1, 'p2', ?)")
        .run(JSON.stringify({ kind: "TaskMovedIn", task: { id: "t_moved" } }));
      const pairs = collectHistoryOraclePairs(oracleDb, {
        profiles: [{ id: "p1" }, { id: "p2" }],
        deletedProfiles: [],
        tasks: [{ id: "t1", profile_id: "p1" }],
        purged: ["t_purged"],
      });
      expect(pairs).toContainEqual({ profile: "p1", task_id: "t1" });
      expect(pairs).toContainEqual({ profile: "p1", task_id: "t_purged" });
      expect(pairs).toContainEqual({ profile: "p2", task_id: "t_moved" });
    } finally {
      oracleDb.close(true);
    }

    // 2. TaskHistoryRedacted.replay.tasks retaining a purged task ID fails Step 6 check
    const fLeak = withFixture({ extraUnredactedInPurgedJson: true });
    let leakErr: unknown;
    try {
      migrateLegacyStore({
        sourcePath: fLeak.sourceDbPath,
        targetPath: fLeak.targetDbPath,
        hooks: {
          afterStageBuilt(stagedPath) {
            const db = new Database(stagedPath, {
              readwrite: true,
              strict: true,
            });
            if ("function" in db && typeof db.function === "function") {
              db.function("domain_write_allowed", () => 1);
              db.function("purge_history_allowed", () => 1);
            }
            const row = db
              .query<{ event: string }, []>(
                "SELECT event FROM op_log WHERE seq = 30",
              )
              .get();
            const parsed = JSON.parse(row?.event ?? "{}") as {
              replay: {
                tasks: Array<{
                  before: Record<string, unknown> | null;
                  after: Record<string, unknown> | null;
                }>;
              };
            };
            const firstBefore = parsed.replay.tasks[0]?.before;
            if (firstBefore) {
              parsed.replay.tasks.push({
                before: { ...firstBefore, id: "t_purged" },
                after: null,
              });
            }
            db.prepare("UPDATE op_log SET event = ? WHERE seq = 30").run(
              JSON.stringify(parsed),
            );
            db.close(true);
          },
        },
      });
    } catch (error) {
      leakErr = error;
    }
    expect(leakErr).toBeInstanceOf(MigrationRefusal);
    expect((leakErr as MigrationRefusal).code).toBe("verification_failed");
    expect((leakErr as MigrationRefusal).message).toContain(
      "replay.tasks leaks purged task id t_purged",
    );
    expect(existsSync(fLeak.targetDir)).toBe(false);

    // 3. Target path containing '#' works cleanly end-to-end (pathToFileURL URI encoding)
    const fHash = withFixture();
    const hashTargetPath = join(
      fHash.scratchRoot,
      "rewrite#hash-dir",
      "todo.db",
    );
    const receipt = migrateLegacyStore({
      sourcePath: fHash.sourceDbPath,
      targetPath: hashTargetPath,
    });
    expect(receipt.target.path).toContain("rewrite#hash-dir");
    const verified = verifyMigratedStore({
      sourcePath: fHash.sourceDbPath,
      targetPath: hashTargetPath,
    });
    expect(verified.op_log.canonical_sha256).toBe(
      receipt.op_log.canonical_sha256,
    );
  });
});
