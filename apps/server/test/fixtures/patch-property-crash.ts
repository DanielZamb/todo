import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeSync } from "node:fs";
import { TaskId, Version } from "@todo/domain";
import { createAuthority, openStore, type Store } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { setupFeed, timestamp, work } from "./feed-store.ts";
import {
  compareCut,
  fullCut,
  publicReader,
  routeRequest,
} from "./patch-property-client.ts";
import { appendCommand } from "./patch-property-scratch.ts";

const id = TaskId.make("crash");
const title = "Changed at the commit boundary";
type Boundary = "before-commit" | "after-commit";

function open<A, E>(
  path: string,
  use: (store: Store) => Effect.Effect<A, E, import("effect/Scope").Scope>,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(openStore({ path, walByteLimit: 4 * 1024 * 1024 }), use),
    ),
  );
}

function die(marker: string): never {
  writeSync(1, `${marker}\n`);
  process.kill(process.pid, "SIGKILL");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  throw new Error("Fault child survived SIGKILL");
}

function armBeforeCommit() {
  const original = Database.prototype.exec;
  Database.prototype.exec = function (sql, ...bindings) {
    if (sql === "COMMIT" && this.inTransaction) {
      const task = this.query<{ version: number; title: string }, [TaskId]>(
        "SELECT version, json_extract(payload, '$.title') AS title FROM tasks WHERE id = ?",
      ).get(id);
      if (task?.title === title) {
        Database.prototype.exec = original;
        assert.deepEqual(task, { version: 2, title });
        assert.deepEqual(
          this.query(
            `SELECT from_version, to_version, outcome FROM op_log
           WHERE json_extract(event, '$.after.title') = ? ORDER BY seq DESC LIMIT 1`,
          ).get(title),
          { from_version: 1, to_version: 2, outcome: "committed" },
        );
        die("before-commit matched log and Task Version 2");
      }
    }
    return original.call(this, sql, ...bindings);
  };
}

export async function crashChild(path: string, boundary: Boundary) {
  const credential = await Bun.stdin.text();
  assert(credential);
  await open(path, (store) =>
    Effect.promise(async () => {
      const authority = createAuthority(store);
      if (boundary === "before-commit") armBeforeCommit();
      const result = await authority.append(
        {
          profile: work,
          credential,
          generation: 1,
          occurredAt: timestamp(Date.now()),
          command: {
            kind: "EditTask",
            id,
            expectedVersion: Version.make(1),
            changes: { title },
          },
          ...(boundary === "after-commit" && {
            observe: (sample) => {
              if (
                sample.stage === "projection" &&
                sample.outcome === "completed"
              ) {
                const read = authority.taskHistory(
                  { profile: work, credential },
                  id,
                );
                assert.equal(read.kind, "read");
                assert.equal(read.value.at(-1)?.to_version, 2);
                die("after-commit matched durable log before wake");
              }
            },
          }),
        },
        () => {
          writeSync(1, "unexpected wake\n");
        },
      );
      assert.fail(`Append returned before crash injection: ${result.kind}`);
    }),
  );
}

export async function crashCase(path: string, boundary: Boundary) {
  const { fixture, before } = await open(path, (store) =>
    Effect.gen(function* () {
      const fixture = yield* Effect.promise(() => setupFeed(store));
      const http = yield* feedHttp(store, fixture);
      const before = yield* Effect.promise(async () => {
        assert.equal(
          (
            await appendCommand(fixture, {
              kind: "CreateTask",
              id,
              title: "Original before crash",
            })
          ).kind,
          "Committed",
        );
        assert.equal(
          (
            await appendCommand(fixture, {
              kind: "EditTask",
              id,
              expectedVersion: Version.make(2),
              changes: { title: "durably rejected" },
            })
          ).kind,
          "Conflict",
        );
        return fullCut(http, fixture.credential);
      });
      return { fixture, before };
    }),
  );

  const result = spawnSync(process.execPath, [`child-${boundary}`, path], {
    input: fixture.credential,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE ?? process.env.HOME,
      TMPDIR: process.env.TMPDIR,
    },
    timeout: 6000,
  });
  assert.ifError(result.error);
  const expectedMarker =
    boundary === "before-commit"
      ? "before-commit matched log and Task Version 2\n"
      : "after-commit matched durable log before wake\n";
  console.log(
    JSON.stringify({
      case: boundary,
      pid: result.pid,
      code: result.status,
      signal: result.signal,
      stdout: result.stdout,
      stderr: result.stderr,
    }),
  );
  assert.deepEqual(
    [result.status, result.signal, result.stdout, result.stderr],
    [null, "SIGKILL", expectedMarker, ""],
  );

  await open(path, (store) =>
    Effect.gen(function* () {
      const authority = createAuthority(store);
      const http = yield* feedHttp(store, { ...fixture, authority });
      yield* Effect.promise(async () => {
        const { credential } = fixture;
        const history = authority.taskHistory(
          { profile: work, credential },
          id,
        );
        assert.equal(history.kind, "read");
        const entries = history.value.map(
          ({ outcome, reason, from_version, to_version }) => [
            outcome,
            reason,
            from_version,
            to_version,
          ],
        );
        const expected = [
          ["committed", null, null, 1],
          ["rejected", "conflict", 2, null],
        ];
        const committed = boundary === "after-commit";
        if (committed) expected.push(["committed", null, 1, 2]);
        assert.deepEqual(entries, expected);
        const fresh = await fullCut(http, credential);
        const recovered = fresh.value.tasks.find((task) => task.id === id);
        assert.equal(recovered?.version, committed ? 2 : 1);
        assert.equal(
          recovered?.title,
          committed ? title : "Original before crash",
        );
        if (committed) {
          assert.notEqual(fresh.value.cursor, before.value.cursor);
          assert.equal(fresh.value.through.seq, before.value.through.seq + 2);
        } else {
          assert.deepEqual(fresh.value, before.value);
        }
        const client = publicReader({
          credential,
          http: (request) => routeRequest(http, request),
        });
        try {
          await client.waitFor(
            () => client.publications.length === 1,
            "client reopens after crash",
          );
          compareCut(client.sync.getSnapshot(), fresh.value, boundary);
        } finally {
          await client.stop();
        }
      });
    }),
  );
  return { case: `recovered-${boundary}`, wake: false };
}
