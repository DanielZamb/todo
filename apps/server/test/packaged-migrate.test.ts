import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import {
  AttachmentImage,
  CredentialInfo,
  ProfileList,
  PurgeReport,
  SnapshotList,
  SnapshotRestoreReport,
  TaskRead,
} from "@todo/contract";
import type { MigrationReceipt } from "@todo/store";
import { Schema } from "effect";
import {
  createRichC15Fixture,
  ownerPassphrase,
  SAMPLE_GIF,
  SAMPLE_PNG,
} from "../../../packages/store/test/fixtures/c15-fixture.ts";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";
import { binary, unauthorized } from "./fixtures/profile-lifecycle.ts";

const sha256File = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

function runMigrateBin(
  exe: string,
  args: readonly string[],
  homePath: string,
  cwd = homePath,
) {
  const tmpDir = join(homePath, "tmp");
  mkdirSync(tmpDir, { mode: 0o700, recursive: true });
  return spawnSync(exe, ["migrate", ...args], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: homePath,
      USERPROFILE: homePath,
      TMPDIR: tmpDir,
    },
    encoding: "utf8",
    timeout: 15_000,
  });
}

describe.skipIf(!binary)("packaged M7-4 migrate binary and live server", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it("runs compiled todo-server migrate --dry-run, real migration with vendored SQLite 3.54.1 VACUUM INTO, --verify-only, and exit 2/78 refusals", {
    timeout: 30_000,
  }, () => {
    const f = createRichC15Fixture();
    cleanups.push(f.cleanup);

    const cliHome = createScratchDirectory("m74-bin-cli-");
    cleanups.push(() => cliHome.remove());

    // Usage / argument refusals exit 2 cleanly.
    const badPath = runMigrateBin(
      binary,
      ["--source", "relative.db", "--target", f.targetDbPath],
      cliHome.path,
    );
    expect(badPath.signal).toBeNull();
    expect(badPath.status).toBe(2);
    expect(badPath.stdout).toBe("");
    expect(badPath.stderr).toContain("todo-server:");

    const conflictingFlags = runMigrateBin(
      binary,
      [
        "--source",
        f.sourceDbPath,
        "--target",
        f.targetDbPath,
        "--dry-run",
        "--verify-only",
      ],
      cliHome.path,
    );
    expect(conflictingFlags.signal).toBeNull();
    expect(conflictingFlags.status).toBe(2);
    expect(conflictingFlags.stderr).toContain("todo-server:");

    // Missing sibling libtodo-sqlite3.dylib exits 78.
    const isolatedBinDir = join(cliHome.path, "isolated-bin");
    const foreignCwd = join(cliHome.path, "foreign-cwd");
    mkdirSync(isolatedBinDir, { mode: 0o700 });
    mkdirSync(foreignCwd, { mode: 0o700 });
    const isolatedExe = join(isolatedBinDir, "todo-server");
    copyFileSync(binary, isolatedExe);
    const noEngine = runMigrateBin(
      isolatedExe,
      [
        "--source",
        f.sourceDbPath,
        "--target",
        join(cliHome.path, "no-engine-target.db"),
      ],
      cliHome.path,
      foreignCwd,
    );
    expect(noEngine.signal).toBeNull();
    expect(noEngine.status).toBe(78);
    expect(noEngine.stderr).toContain("todo-server:");

    // Dry-run audits without publishing target database.
    const dryRun = runMigrateBin(
      binary,
      ["--source", f.sourceDbPath, "--target", f.targetDbPath, "--dry-run"],
      cliHome.path,
    );
    expect(dryRun.signal).toBeNull();
    expect(dryRun.status).toBe(0);
    expect(dryRun.stderr).toBe("");
    expect(dryRun.stdout).toContain("Dry-run audit complete (schema v10)");
    expect(existsSync(f.targetDbPath)).toBe(false);

    // Real migration using unmocked vendored SQLite 3.54.1 copyStagedSnapshot (VACUUM INTO).
    const migrated = runMigrateBin(
      binary,
      ["--source", f.sourceDbPath, "--target", f.targetDbPath, "--json"],
      cliHome.path,
    );
    expect(migrated.signal).toBeNull();
    expect(migrated.status).toBe(0);
    expect(migrated.stderr).toBe("");
    const receipt = JSON.parse(migrated.stdout) as MigrationReceipt;
    expect(receipt.mode).toBe("migrate");
    expect(receipt.source.unchanged).toBe(true);
    expect(receipt.target.schema_version).toBe(10);
    expect(receipt.attachments.copied_count).toBeGreaterThanOrEqual(3);
    expect(receipt.baseline_snapshot?.reason).toBe("post-migration");
    if (!receipt.baseline_snapshot) {
      throw new Error("Expected post-migration baseline_snapshot");
    }
    expect(existsSync(receipt.baseline_snapshot.path)).toBe(true);
    expect(sha256File(receipt.baseline_snapshot.path)).toBe(
      receipt.baseline_snapshot.sha256,
    );

    // Independent verification passes on the migrated target.
    const verified = runMigrateBin(
      binary,
      [
        "--source",
        f.sourceDbPath,
        "--target",
        f.targetDbPath,
        "--verify-only",
        "--json",
      ],
      cliHome.path,
    );
    expect(verified.signal).toBeNull();
    expect(verified.status).toBe(0);
    expect(verified.stderr).toBe("");
    const verifyReceipt = JSON.parse(verified.stdout) as MigrationReceipt;
    expect(verifyReceipt.mode).toBe("verify_only");

    // Re-running migration on populated target refuses fail-closed with exit 2.
    const repeat = runMigrateBin(
      binary,
      ["--source", f.sourceDbPath, "--target", f.targetDbPath],
      cliHome.path,
    );
    expect(repeat.signal).toBeNull();
    expect(repeat.status).toBe(2);
    expect(repeat.stderr).toContain("Target already contains");
  });

  it("serves migrated auth, tasks, relocated images, purge, and snapshot dry-run restore from compiled todo-server", {
    timeout: 30_000,
  }, async () => {
    const f = createRichC15Fixture();
    cleanups.push(f.cleanup);

    const serverHome = createScratchDirectory("m74-bin-srv-");
    cleanups.push(() => serverHome.remove());

    const migrated = runMigrateBin(
      binary,
      ["--source", f.sourceDbPath, "--target", f.targetDbPath, "--json"],
      serverHome.path,
    );
    expect(migrated.status).toBe(0);
    const receipt = JSON.parse(migrated.stdout) as MigrationReceipt;
    const postMigrationId = receipt.baseline_snapshot?.id;
    expect(postMigrationId).toBeDefined();
    expect(receipt.baseline_snapshot?.reason).toBe("post-migration");
    const baselinePath = receipt.baseline_snapshot?.path;
    expect(baselinePath).toBeDefined();
    if (!postMigrationId || !baselinePath) return;
    expect(existsSync(baselinePath)).toBe(true);
    expect(sha256File(baselinePath)).toBe(receipt.baseline_snapshot?.sha256);
    expect(existsSync(baselinePath.replace(/\.sqlite$/u, ".json"))).toBe(true);

    const server = launchServer(binary, serverHome.path, {
      TODO_DB: f.targetDbPath,
    });
    try {
      const ready = await server.ready;
      expect(ready.engine.version).toBe("3.54.1");
      const http = caller(ready.port);

      // Migrated candidate 15 owner passphrase signs in live.
      const session = await http.login(ownerPassphrase);
      expect(session.startsWith("ses_")).toBe(true);

      // Omitted candidate 15 session refuses cleanly with 401.
      const omitted = await http.call("GET", "/auth/tokens", 401, {
        authorization: f.omittedSessionSecret,
      });
      expect(omitted.body).toEqual(unauthorized("invalid_credential"));

      const omittedWhoami = await http.call("GET", "/auth/session", 401, {
        authorization: f.omittedSessionSecret,
      });
      expect(omittedWhoami.headers.get("server-timing")).toBeNull();
      expect(omittedWhoami.body).toEqual(unauthorized("invalid_credential"));

      // Live GET /auth/session (P2 4a65ad41) against migrated Owner Session & scoped Token.
      const ownerWhoami = await http.call("GET", "/auth/session", 200);
      expect(ownerWhoami.headers.get("cache-control")).toBe("no-store");
      expect(ownerWhoami.headers.get("server-timing")).toContain(
        "todo-handler;dur=",
      );
      expect(ownerWhoami.body).not.toHaveProperty("credential");
      expect(ownerWhoami.body).not.toHaveProperty("secret_hash");
      expect(
        Schema.decodeUnknownSync(CredentialInfo)(ownerWhoami.body),
      ).toMatchObject({
        kind: "session",
        name: null,
        profile: null,
        scope: "read-write",
        revoked_at: null,
      });

      const tokenWhoami = await http.call("GET", "/auth/session", 200, {
        authorization: f.activeTokenSecret,
      });
      expect(tokenWhoami.headers.get("cache-control")).toBe("no-store");
      expect(tokenWhoami.headers.get("server-timing")).toBeNull();
      expect(tokenWhoami.body).not.toHaveProperty("credential");
      expect(tokenWhoami.body).not.toHaveProperty("secret_hash");
      expect(
        Schema.decodeUnknownSync(CredentialInfo)(tokenWhoami.body),
      ).toMatchObject({
        kind: "token",
        name: "ci-runner",
        profile: "p1",
        scope: "read-write",
        revoked_at: null,
      });

      const tokens = Schema.decodeUnknownSync(Schema.Array(CredentialInfo))(
        (await http.call("GET", "/auth/tokens", 200)).body,
      );
      expect(
        tokens.some(
          (item) =>
            item.kind === "token" &&
            item.name === "ci-runner" &&
            item.profile === "p1" &&
            item.revoked_at === null,
        ),
      ).toBe(true);

      const profiles = Schema.decodeUnknownSync(ProfileList)(
        (await http.call("GET", "/profiles", 200)).body,
      );
      expect(profiles.map((p) => p.id).sort()).toEqual(["p1", "p2"]);

      // Migrated scoped token authenticates against profile p1.
      const p1Tasks = Schema.decodeUnknownSync(Schema.Array(TaskRead))(
        (
          await http.call("GET", "/profiles/p1/tasks", 200, {
            authorization: f.activeTokenSecret,
          })
        ).body,
      );
      expect(p1Tasks.some((t) => t.id === "t1")).toBe(true);

      const p2Tasks = Schema.decodeUnknownSync(Schema.Array(TaskRead))(
        (await http.call("GET", "/profiles/p2/tasks", 200)).body,
      );
      expect(p2Tasks.some((t) => t.id === "t_moved")).toBe(true);

      // Relocated managed attachments load accurately from target attachments root.
      const pngReply = Schema.decodeUnknownSync(AttachmentImage)(
        (
          await http.call(
            "GET",
            "/profiles/p1/tasks/t1/attachments/att-png/image",
            200,
            { authorization: f.activeTokenSecret },
          )
        ).body,
      );
      expect(pngReply.mime_type).toBe("image/png");
      expect(Buffer.from(pngReply.data, "base64")).toEqual(SAMPLE_PNG);

      const gifReply = Schema.decodeUnknownSync(AttachmentImage)(
        (
          await http.call(
            "GET",
            "/profiles/p2/tasks/t_moved/attachments/att-gif/image",
            200,
          )
        ).body,
      );
      expect(gifReply.mime_type).toBe("image/gif");
      expect(Buffer.from(gifReply.data, "base64")).toEqual(SAMPLE_GIF);

      // Live Purge succeeds (no raw c15 application_id=0 snapshots blocking Snapshot checks).
      const purgeReply = Schema.decodeUnknownSync(PurgeReport)(
        (
          await http.call("POST", "/profiles/p1/tasks/t_del_dep/purge", 200, {
            payload: { from_version: 2 },
          })
        ).body,
      );
      expect(purgeReply.status).toBe("deleted");

      const snapshots = Schema.decodeUnknownSync(SnapshotList)(
        (await http.call("GET", "/snapshots", 200)).body,
      );
      expect(
        snapshots.snapshots.some((snap) => snap.reason === "pre-purge"),
      ).toBe(true);
      const baselineSnap = snapshots.snapshots.find(
        (snap) =>
          (snap.reason === "daily" ||
            (snap.id === postMigrationId &&
              snap.reason === "post-migration")) &&
          snap.schema_version === 10 &&
          snap.seq === receipt.op_log.max_seq,
      );
      expect(baselineSnap).toBeDefined();
      if (!baselineSnap) return;

      const restorePreview = Schema.decodeUnknownSync(SnapshotRestoreReport)(
        (
          await http.call(
            "POST",
            `/snapshots/${baselineSnap.id}/restore`,
            200,
            {
              payload: { dry_run: true },
            },
          )
        ).body,
      );
      expect(restorePreview.dry_run).toBe(true);
      expect(restorePreview.id).toBe(baselineSnap.id);
    } finally {
      expect((await server.stop()).stderr).toBe("");
    }
  });
});
