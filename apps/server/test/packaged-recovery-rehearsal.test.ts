import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { DiagnosticsSnapshot } from "@todo/profiler";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import {
  bootstrap,
  reset,
  streamReader,
  streamRequest,
} from "./fixtures/feed-wire.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const decodeDiagnostics = Schema.decodeUnknownSync(DiagnosticsSnapshot);
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const purgeMarker = "M73_RECOVERY_PURGE_MARKER";

type SnapshotReport = {
  readonly id: string;
  readonly seq: number;
};

type RestoreReport = {
  readonly id: string;
  readonly dry_run: boolean;
  readonly generation: string;
  readonly operation_position?: {
    readonly generation: string;
    readonly seq: number;
  };
  readonly safety_snapshot: {
    readonly id: string;
    readonly reason: string;
  } | null;
};

function findMatchingStageDirs(
  parentDir: string,
  inode: bigint,
  device: bigint,
) {
  const dirs: string[] = [];
  for (const entry of readdirSync(parentDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidateDir = join(parentDir, entry.name);
    const bound = join(candidateDir, "s");
    const boundStat = lstatSync(bound, { bigint: true, throwIfNoEntry: false });
    if (
      boundStat?.isSocket() &&
      boundStat.ino === inode &&
      boundStat.dev === device
    ) {
      dirs.push(candidateDir);
    }
  }
  return dirs;
}

describe.skipIf(!binary)(
  "M7-3 packaged todo-server SIGKILL crash, socket recovery, WAL replay, and Restore rehearsal",
  { timeout: 60_000 },
  () => {
    it("recovers from hard SIGKILL with stale .sock and active WAL tail, restores cleanly with SSE Reset, and survives final restart", async () => {
      const home = createScratchDirectory("m73-recovery-");
      const database = join(home.path, ".todo", "todo.db");
      const socket = `${database}.sock`;
      const passphrase = randomBytes(24).toString("base64url");

      let first: ReturnType<typeof launchServer> | undefined;
      let second: ReturnType<typeof launchServer> | undefined;
      let third: ReturnType<typeof launchServer> | undefined;
      let firstKilled = false;
      let patchStream: ReturnType<typeof streamReader> | undefined;

      try {
        // Phase 1: Boot first server, upload attachment, link dependency, take baseline Snapshot.
        first = launchServer(binary, home.path, { TODO_DB: database });
        const ready1 = await first.ready;
        expect(ready1.engine.version).toBe("3.54.1");

        await provision(socket, {
          kind: "init",
          profile: "default",
          passphrase,
        });
        const http1 = caller(ready1.port);
        await http1.login(passphrase);

        const blocker = await http1.write("POST", "/profiles/default/tasks", {
          title: "Recovery blocker task",
          priority: "P2",
        });
        const keptBase = await http1.write("POST", "/profiles/default/tasks", {
          title: "Recovery baseline task",
          priority: "P1",
        });
        const keptLinked = (
          await http1.call(
            "POST",
            `/profiles/default/tasks/${keptBase.id}/dependencies`,
            200,
            { payload: { blocker_id: blocker.id, from_version: 1 } },
          )
        ).body as { readonly to_version: number };
        expect(keptLinked.to_version).toBe(2);

        const keptWithImage = await http1.write(
          "POST",
          `/profiles/default/tasks/${keptBase.id}/attachments/upload`,
          {
            from_version: 2,
            mime_type: "image/png",
            data: png,
            label: "Baseline receipt",
            name: "receipt.png",
          },
        );
        expect(keptWithImage.version).toBe(3);
        const image = keptWithImage.attachments?.find(
          (item) => item.kind === "image",
        );
        if (!image) throw new Error("Expected uploaded managed image");
        const imagePath = `/profiles/default/tasks/${keptBase.id}/attachments/${image.id}/image`;
        await http1.call("GET", imagePath, 200);

        const snap = (
          await http1.call("POST", "/snapshots", 200, {
            payload: { reason: "before-incident" },
          })
        ).body as SnapshotReport;

        // Phase 2: Post-snapshot writes + Purge + live WAL tail, then hard SIGKILL.
        const postSnap = await http1.write("POST", "/profiles/default/tasks", {
          title: "Created after snapshot",
        });
        const sensitive = await http1.write("POST", "/profiles/default/tasks", {
          title: `Sensitive ${purgeMarker}`,
          description: `${purgeMarker} payload`,
        });
        const deleted = await http1.write(
          "DELETE",
          `/profiles/default/tasks/${sensitive.id}?from_version=1`,
        );
        await http1.call(
          "POST",
          `/profiles/default/tasks/${sensitive.id}/purge`,
          200,
          { payload: { from_version: deleted.version } },
        );

        let lastPreCrash = postSnap;
        for (let i = 0; i < 15; i++) {
          lastPreCrash = await http1.write("POST", "/profiles/default/tasks", {
            title: `WAL tail write ${i}`,
          });
        }

        const staleSockStat = lstatSync(socket, { bigint: true });
        expect(staleSockStat.isSocket()).toBe(true);
        const stageDirsBefore = findMatchingStageDirs(
          dirname(database),
          staleSockStat.ino,
          staleSockStat.dev,
        );
        expect(stageDirsBefore).toHaveLength(1);

        firstKilled = true;
        first.child.kill("SIGKILL");
        const killed = await first.result;
        expect(killed.signal).toBe("SIGKILL");

        // Orphaned socket, staging dir, and WAL must remain immediately after SIGKILL.
        expect(existsSync(socket)).toBe(true);
        const stageDir = stageDirsBefore[0];
        if (!stageDir) throw new Error("Expected matching staging socket dir");
        expect(existsSync(stageDir)).toBe(true);
        expect(existsSync(`${database}-wal`)).toBe(true);
        expect(statSync(`${database}-wal`).size).toBeGreaterThan(0);

        // Phase 3: Reboot todo-server on same DB and verify socket/WAL/diagnostics recovery.
        second = launchServer(binary, home.path, { TODO_DB: database });
        const ready2 = await second.ready;
        expect(ready2.engine.version).toBe("3.54.1");

        const freshSockStat = lstatSync(socket, { bigint: true });
        expect(freshSockStat.ino).not.toBe(staleSockStat.ino);
        expect(
          findMatchingStageDirs(
            dirname(database),
            staleSockStat.ino,
            staleSockStat.dev,
          ),
        ).toEqual([]);
        expect(await provision(socket, { kind: "endpoint" })).toMatchObject({
          port: ready2.port,
        });

        const http2 = caller(ready2.port);
        const owner2 = await http2.login(passphrase);
        const diag = decodeDiagnostics(
          (await http2.call("GET", "/diagnostics", 200)).body,
        );
        expect(diag.errors).toEqual([]);
        expect(diag.storage.journal_pending).toBe(false);

        expect(
          (
            await http2.call(
              "GET",
              `/profiles/default/tasks/${keptBase.id}`,
              200,
            )
          ).body,
        ).toMatchObject({
          version: 3,
          depends_on: [blocker.id],
        });
        await http2.call("GET", imagePath, 200);
        await http2.call("GET", `/profiles/default/tasks/${postSnap.id}`, 200);
        await http2.call(
          "GET",
          `/profiles/default/tasks/${lastPreCrash.id}`,
          200,
        );
        await http2.call("GET", `/profiles/default/tasks/${sensitive.id}`, 404);

        const afterCrash = await http2.write(
          "POST",
          "/profiles/default/tasks",
          {
            title: "After crash write",
          },
        );
        expect(afterCrash.operation_position?.seq ?? 0).toBeGreaterThan(
          lastPreCrash.operation_position?.seq ?? 0,
        );

        // Phase 4: Open Patches SSE, preview + apply Restore, verify Reset & final clean restart.
        patchStream = streamReader(
          await fetch(
            streamRequest(
              `http://127.0.0.1:${ready2.port}/profiles/default/patches`,
              owner2,
            ),
          ),
        );
        await bootstrap(patchStream);

        const dry = (
          await http2.call("POST", `/snapshots/${snap.id}/restore`, 200, {
            payload: { dry_run: true },
          })
        ).body as RestoreReport;
        expect(dry).toMatchObject({
          id: snap.id,
          dry_run: true,
          safety_snapshot: null,
          generation: "initial",
        });

        const applied = (
          await http2.call("POST", `/snapshots/${snap.id}/restore`, 200, {
            payload: { dry_run: false },
          })
        ).body as RestoreReport;
        expect(applied.dry_run).toBe(false);
        expect(applied.generation).toMatch(/^[0-9a-f-]{36}$/u);
        expect(applied.safety_snapshot?.reason).toBe("pre-restore");

        const resetFrame = await reset(patchStream);
        expect(resetFrame).toEqual({
          kind: "reset",
          reason: "generation_changed",
        });
        patchStream = undefined;

        await http2.call("GET", `/profiles/default/tasks/${keptBase.id}`, 200);
        await http2.call("GET", `/profiles/default/tasks/${blocker.id}`, 200);
        await http2.call("GET", `/profiles/default/tasks/${postSnap.id}`, 404);
        await http2.call(
          "GET",
          `/profiles/default/tasks/${afterCrash.id}`,
          404,
        );
        await http2.call("GET", `/profiles/default/tasks/${sensitive.id}`, 404);

        const listedSnapshots = (await http2.call("GET", "/snapshots", 200))
          .body as { snapshots: { id: string }[] };
        expect(
          listedSnapshots.snapshots.some(
            (item) => item.id === applied.safety_snapshot?.id,
          ),
        ).toBe(true);

        await second.stop();
        second = undefined;
        expect(existsSync(socket)).toBe(false);

        const snapshotsDir = join(dirname(database), "snapshots");
        const residualFiles = [
          database,
          ...(existsSync(`${database}-wal`) ? [`${database}-wal`] : []),
          ...readdirSync(snapshotsDir)
            .filter((name) => name.endsWith(".sqlite"))
            .map((name) => join(snapshotsDir, name)),
        ];
        for (const file of residualFiles) {
          expect(readFileSync(file).includes(purgeMarker), file).toBe(false);
        }

        // Final clean restart checks persistence & new generation adoption.
        third = launchServer(binary, home.path, { TODO_DB: database });
        const ready3 = await third.ready;
        const http3 = caller(ready3.port);
        await http3.login(passphrase);
        expect(
          (
            await http3.call(
              "GET",
              `/profiles/default/tasks/${keptBase.id}`,
              200,
            )
          ).body,
        ).toMatchObject({ version: 3 });
        await http3.call("GET", imagePath, 200);
        await http3.call("GET", `/profiles/default/tasks/${postSnap.id}`, 404);
        await http3.call("GET", `/profiles/default/tasks/${sensitive.id}`, 404);

        const afterRestart = await http3.write(
          "POST",
          "/profiles/default/tasks",
          { title: "After restore restart write" },
        );
        expect(afterRestart.operation_position?.generation).toBe(
          applied.generation,
        );
        await third.stop();
        third = undefined;
      } finally {
        const stopOrKill = async (
          handle: ReturnType<typeof launchServer> | undefined,
        ) => {
          if (!handle) return;
          try {
            await handle.stop();
          } catch {
            handle.child.kill("SIGKILL");
          }
        };
        try {
          if (patchStream) {
            await patchStream.cancel().catch(() => undefined);
          }
          await stopOrKill(third);
          await stopOrKill(second);
          if (first && !firstKilled) {
            await stopOrKill(first);
          } else if (
            first &&
            first.child.exitCode === null &&
            first.child.signalCode === null
          ) {
            first.child.kill("SIGKILL");
          }
        } finally {
          home.remove();
        }
      }
    });
  },
);
