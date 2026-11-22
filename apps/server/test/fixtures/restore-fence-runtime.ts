import assert from "node:assert/strict";
import { join } from "node:path";
import { CONTRACT_MAJOR, TaskWrite } from "@todo/contract";
import { OpLogEntry } from "@todo/domain/history";
import { openStore } from "@todo/store";
import { Effect, Schema } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { setupFeed, work } from "./feed-store.ts";

// Test-only: this marker and the latch below exist in this fixture and in no
// product build; packaged-restore-fence.test.ts searches the server for them.
const latchMarker = "m64-test-only-http-delete-admission-latch";
const directory = process.argv[2];
if (!directory) throw new Error("Expected fixture scratch directory");
const decodeTask = Schema.decodeUnknownSync(TaskWrite);
const decodeHistory = Schema.decodeUnknownSync(Schema.Array(OpLogEntry));

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const store = yield* openStore({
        path: join(directory, "todo.db"),
        walByteLimit: 64 * 1024 * 1024,
      });
      const fixture = yield* Effect.promise(() => setupFeed(store));
      const admitted = Promise.withResolvers<number>();
      const release = Promise.withResolvers<void>();
      let heldId: string | undefined;
      const instrumented = {
        ...fixture.authority,
        async append(...args: Parameters<typeof fixture.authority.append>) {
          const [input] = args;
          if (
            input.command.kind === "DeleteTask" &&
            input.command.id === heldId
          ) {
            admitted.resolve(input.generation);
            await release.promise;
          }
          return fixture.authority.append(...args);
        },
      };
      const http = yield* feedHttp(store, {
        ...fixture,
        authority: instrumented,
      });
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: (request) => http.handle(request),
      });
      const base = `http://127.0.0.1:${server.port}`;
      console.log(JSON.stringify({ latchMarker, port: server.port }));
      const path = (id?: string) =>
        `/profiles/${work}/tasks${id ? `/${id}` : ""}`;
      const call = async (
        method: string,
        route: string,
        status: number,
        payload?: object,
      ) => {
        const reply = await fetch(base + route, {
          method,
          headers: {
            authorization: `Bearer ${fixture.credential}`,
            ...(payload === undefined
              ? {}
              : { "content-type": "application/json" }),
          },
          ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
          signal: AbortSignal.timeout(7000),
        });
        const body: unknown = await reply.json();
        assert.equal(
          reply.status,
          status,
          `${method} ${route}: ${JSON.stringify(body)}`,
        );
        assert.equal(
          reply.headers.get("x-todo-contract-major"),
          String(CONTRACT_MAJOR),
        );
        return body;
      };
      const history = async (id: string) =>
        decodeHistory(await call("GET", `${path(id)}/history`, 200));

      yield* Effect.promise(async () => {
        let older: Promise<unknown> | undefined;
        try {
          const delayed = decodeTask(
            await call("POST", path(), 200, {
              title: "m64-stale-delete-intact",
            }),
          );
          const base1 = (await call("POST", "/snapshots", 200, {
            reason: "restore point",
          })) as { id: string; seq: number };
          const doomed = decodeTask(
            await call("POST", path(), 200, { title: "m64-erased-by-restore" }),
          );
          const oldHistory = await history(delayed.id);
          const generation = () => store.readCut(() => null).marker.generation;
          assert.equal(generation(), 1);
          heldId = delayed.id;
          older = call("DELETE", `${path(delayed.id)}?from_version=1`, 422);
          void older.catch(() => undefined);
          const oldGeneration = await Promise.race([
            admitted.promise,
            new Promise<never>((_, reject) => {
              const timeout = AbortSignal.timeout(6000);
              timeout.addEventListener(
                "abort",
                () => reject(new Error("HTTP DELETE was never admitted")),
                { once: true },
              );
            }),
          ]);
          assert.equal(oldGeneration, 1);
          // Restore the Snapshot while the DELETE waits at its admission.
          const restore = (await call(
            "POST",
            `/snapshots/${base1.id}/restore`,
            200,
            { dry_run: false },
          )) as {
            generation: string;
            operation_position: { generation: string; seq: number };
          };
          assert.equal(generation(), 2);
          release.resolve();
          assert.deepEqual(await older, {
            _tag: "InvalidTask",
            exit_code: 2,
            exit_meaning: "validation or usage",
            message: "stale_generation",
          });
          // The restored Task is intact at its Version, with its History.
          assert.equal(
            decodeTask(await call("GET", path(delayed.id), 200)).version,
            1,
          );
          assert.deepEqual(await history(delayed.id), oldHistory);
          await call("GET", path(doomed.id), 404);
          const next = decodeTask(
            await call("POST", path(), 200, { title: "after the Restore" }),
          );
          assert.deepEqual(
            next.operation_position?.generation,
            restore.generation,
          );
          console.log(
            JSON.stringify({
              restore: restore.operation_position,
              earlierDeleteStatus: 422,
              oldGeneration,
              next: next.operation_position,
            }),
          );
        } finally {
          release.resolve();
          await older?.catch(() => undefined);
          http.close();
          await server.stop(true);
        }
      });
    }),
  ),
);
