import { randomBytes } from "node:crypto";
import { mkdirSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { provisioningSocketPath } from "@todo/contract/provisioning";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { launchDetachedServer } from "./fixtures/detached-process.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { type Stopped, stopOnReady } from "./fixtures/stop-on-ready.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const tasks = "/profiles/work/tasks";

// P1 8d9ecfdd. The CLI starts the server detached and destroys its end of the
// server's stderr once the server is up, so every later stderr write is an EPIPE.
// Bun raises that as an unhandled `error` event on process.stderr; the process
// exits 1 at its next exit, and may stop at once. The server must keep serving
// and exit 0 on a normal shutdown.
describe.skipIf(!binary)("packaged server whose stderr reader is gone", () => {
  it("keeps serving after a serve-time stderr line, and exits 0 on SIGTERM", {
    timeout: 30_000,
  }, async () => {
    const home = createScratchDirectory("p1-stderr-");
    const database = join(home.path, "todo.db");
    const journal = join(home.path, "snapshots", "purged.json");
    const server = launchDetachedServer(binary, home.path, database);
    try {
      const endpoint = await server.endpoint;
      const http = caller(endpoint.port);
      server.closeStderr();

      const passphrase = randomBytes(24).toString("base64url");
      await provision(provisioningSocketPath(database), {
        kind: "init",
        profile: "work",
        passphrase,
      });
      await http.login(passphrase);
      const task = await http.write("POST", tasks, { title: "to be purged" });
      const deleted = await http.write(
        "DELETE",
        `${tasks}/${task.id}?from_version=${task.version}`,
      );
      // A stored Snapshot makes the server create its private folder.
      await http.call("POST", "/snapshots", 200, {
        payload: { reason: "before the forced stderr line" },
      });

      // The forced serve-time line: a directory where the Purged-id journal
      // belongs. The Purge commits, its journal write fails, and the Store logs
      // `todo-store: error: Purge committed, purged-id journal pending` to a
      // stderr that nobody reads any more (packages/store/src/sqlite/store.ts).
      mkdirSync(journal);
      expect(statSync(journal).isDirectory()).toBe(true);
      expect(
        (
          await http.call("POST", `${tasks}/${task.id}/purge`, 200, {
            payload: { from_version: deleted.version },
          })
        ).body,
      ).toMatchObject({ status: "deleted" });

      // Positive control: the journal is pending, set just before the line was
      // written, so a write is refused like a full WAL refuses it.
      expect(
        (
          await http.call("POST", tasks, 500, {
            payload: { title: "refused" },
          })
        ).body,
      ).toMatchObject({
        _tag: "InternalError",
        message: "Storage operation failed",
      });

      // The server keeps serving: health, a read, and a write once the fault clears.
      await http.health(endpoint.build);
      expect((await http.call("GET", tasks, 200)).body).toEqual([]);
      rmdirSync(journal);
      const admitted = await http.write("POST", tasks, { title: "admitted" });
      expect(admitted.title).toBe("admitted");
      expect(server.child.exitCode).toBeNull();
      expect(server.child.signalCode).toBeNull();

      // A normal shutdown is a clean one.
      expect(await server.stop()).toEqual({ code: 0, signal: null });
    } finally {
      try {
        await server.stop();
      } finally {
        home.remove();
      }
    }
  });

  // Fix round 1. The server used to install its SIGTERM handler after it wrote the
  // ready line, so a client that signalled at once could hit the default action and
  // end the process by the signal (exit code null). Every start here is stopped on the
  // first byte of the ready line, with the recorder's open failing (a foreign file, so
  // the server also writes "recording unavailable" to stderr) and eight servers
  // starting at once as the only load. A race this narrow is caught only now and then:
  // this case is a regression net, not a proof.
  it("stops cleanly on a SIGTERM sent at the first byte of the ready line, every time", {
    timeout: 30_000,
  }, async () => {
    const root = createScratchDirectory("p1-stop-");
    const width = 8;
    const batches = 5;
    try {
      const outcomes: Stopped[] = [];
      for (let batch = 0; batch < batches; batch++) {
        const started = Array.from({ length: width }, (_, index) => {
          const home = join(root.path, `run-${batch}-${index}`);
          const recordings = join(home, ".todo", "diagnostic-recordings");
          mkdirSync(recordings, { recursive: true, mode: 0o700 });
          writeFileSync(join(recordings, "recordings.db"), "foreign database", {
            mode: 0o600,
          });
          return stopOnReady(binary, home);
        });
        outcomes.push(...(await Promise.all(started)));
      }
      expect(outcomes).toHaveLength(width * batches);
      expect(
        outcomes
          .filter(
            ({ code, signal, stopMs }) =>
              code !== 0 ||
              signal !== null ||
              stopMs === null ||
              stopMs >= 2000,
          )
          .map(({ code, signal, stopMs }) => ({ code, signal, stopMs })),
      ).toEqual([]);
    } finally {
      root.remove();
    }
  });
});
