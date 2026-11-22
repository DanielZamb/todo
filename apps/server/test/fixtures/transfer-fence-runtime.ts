import assert from "node:assert/strict";
import { join } from "node:path";
import { CONTRACT_MAJOR, TaskWrite } from "@todo/contract";
import { OpLogEntry } from "@todo/domain/history";
import { openStore } from "@todo/store";
import { Effect, Schema } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { foreign, setupFeed, work } from "./feed-store.ts";
import { streamReader } from "./feed-wire.ts";
import { compareCut, fullCut, publicReader } from "./patch-property-client.ts";

const latchMarker = "m63-test-only-http-delete-admission-latch";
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
      const { credential } = fixture;
      const a = fixture.token("source view", work).credential;
      const b = fixture.token("destination view", foreign).credential;
      const patch = (profile: typeof work, secret: string, last?: string) =>
        fetch(`${base}/profiles/${profile}/patches`, {
          headers: {
            authorization: `Bearer ${secret}`,
            ...(last ? { "last-event-id": last } : {}),
          },
          signal: AbortSignal.timeout(7000),
        });
      const fixtureHttp = {
        response: (
          _kind: "patches",
          secret: string,
          headers?: Record<string, string>,
          profile = work,
        ) => patch(profile, secret, headers?.["last-event-id"]),
      };
      const cut = (profile: typeof work, token: string) =>
        fullCut(fixtureHttp, token, undefined, profile);
      const path = (profile: string, id?: string) =>
        `/profiles/${profile}/tasks${id ? `/${id}` : ""}`;
      const call = async (
        method: string,
        route: string,
        status: number,
        payload?: object,
      ) => {
        const reply = await fetch(base + route, {
          method,
          headers: {
            authorization: `Bearer ${credential}`,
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
      const create = async (profile: typeof work, title: string) =>
        decodeTask(await call("POST", path(profile), 200, { title }));
      const history = async (profile: typeof work, id: string) =>
        decodeHistory(await call("GET", `${path(profile, id)}/history`, 200));

      yield* Effect.promise(async () => {
        let older: Promise<unknown> | undefined;
        const readers: ReturnType<typeof publicReader>[] = [];
        try {
          const moving = await create(work, "moving private Task");
          await create(foreign, "foreign private Task");
          const victim = await create(work, "m63-erased-in-feed");
          const delayed = await create(work, "m63-stale-delete-intact");
          const s = path(work, moving.id);
          const d = path(foreign, moving.id);
          const source = publicReader({
            baseUrl: base,
            credential: a,
            profile: work,
          });
          const destination = publicReader({
            baseUrl: base,
            credential: b,
            profile: foreign,
          });
          readers.push(source, destination);
          await Promise.all(
            readers.map((reader) =>
              reader.waitFor(
                () => reader.publications.length === 1,
                "initial scoped Bootstrap",
              ),
            ),
          );
          const sourceStart = await cut(work, a);
          const destinationStart = await cut(foreign, b);
          assert.equal(
            sourceStart.value.tasks.some(({ id }) => id === moving.id),
            true,
          );
          assert.equal(
            destinationStart.value.tasks.some(({ id }) => id === moving.id),
            false,
          );
          const moved = decodeTask(
            await call("POST", `${s}/move`, 200, {
              from_version: 1,
              destination_profile: foreign,
            }),
          );
          assert.equal(moved.profile_id, foreign);
          await Promise.all(
            readers.map((reader) =>
              reader.waitFor(
                () => reader.publications.length >= 2,
                "scoped Move Patch",
              ),
            ),
          );
          const [sourceAfter, destinationAfter] = await Promise.all([
            cut(work, a),
            cut(foreign, b),
          ]);
          compareCut(
            source.publications[1],
            sourceAfter.value,
            "source Move removal",
          );
          compareCut(
            destination.publications[1],
            destinationAfter.value,
            "destination Move insertion",
          );
          assert.deepEqual(sourceAfter.value.through, moved.operation_position);
          assert.deepEqual(
            destinationAfter.value.through,
            moved.operation_position,
          );
          assert.equal(
            sourceAfter.value.tasks.some(({ id }) => id === moving.id),
            false,
          );
          assert.equal(
            destinationAfter.value.tasks.some(({ id }) => id === moving.id),
            true,
          );
          assert.equal(
            JSON.stringify(sourceAfter.value).includes("foreign private Task"),
            false,
          );
          const arrival = (await history(foreign, moving.id)).at(-1);
          assert.equal(arrival?.event.kind, "TaskMovedIn");
          const reverted = decodeTask(
            await call("POST", `${d}/revert`, 200, {
              from_version: 2,
              seq: arrival?.seq,
            }),
          );
          await Promise.all(
            readers.map((reader) =>
              reader.waitFor(
                () => reader.publications.length >= 3,
                "scoped inverse Move Patch",
              ),
            ),
          );
          const [sourceBack, destinationBack] = await Promise.all([
            cut(work, a),
            cut(foreign, b),
          ]);
          assert.deepEqual(
            sourceBack.value.through,
            reverted.operation_position,
          );
          assert.deepEqual(
            destinationBack.value.through,
            reverted.operation_position,
          );
          compareCut(
            source.publications[2],
            sourceBack.value,
            "inverse Move source insertion",
          );
          compareCut(
            destination.publications[2],
            destinationBack.value,
            "inverse Move destination removal",
          );
          const resumed = streamReader(
            await patch(work, a, sourceAfter.value.cursor),
          );
          try {
            const frame = await resumed.frame();
            assert.equal(frame.event, "patch");
            assert.equal(frame.id, sourceBack.value.cursor);
          } finally {
            await resumed.cancel();
          }

          const victimPath = path(work, victim.id);
          await call("DELETE", `${victimPath}?from_version=1`, 200);
          const initial = await cut(work, a);
          const oldTargetHistory = await history(work, delayed.id);
          heldId = delayed.id;
          older = call(
            "DELETE",
            `${path(work, delayed.id)}?from_version=1`,
            422,
          );
          // Handle a failure in the time before the latch reports admission.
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
          const purge = await call("POST", `${victimPath}/purge`, 200, {
            from_version: 2,
          });
          assert.equal(store.readCut(() => null).marker.generation, 2);
          release.resolve();
          assert.deepEqual(await older, {
            _tag: "InvalidTask",
            exit_code: 2,
            exit_meaning: "validation or usage",
            message: "stale_generation",
          });
          assert.equal(
            decodeTask(await call("GET", path(work, delayed.id), 200)).version,
            1,
          );
          assert.deepEqual(await history(work, delayed.id), oldTargetHistory);
          const stale = streamReader(
            await patch(work, a, initial.value.cursor),
          );
          try {
            const frame = await stale.frame();
            assert.equal(frame.event, "reset");
            assert.equal(frame.id, undefined);
            assert.deepEqual(JSON.parse(frame.data), {
              kind: "reset",
              reason: "generation_changed",
            });
          } finally {
            await stale.cancel();
          }
          const replacement = await cut(work, a);
          assert.equal(replacement.value.through.generation, "initial");
          assert.equal(
            JSON.stringify(replacement).includes("m63-erased-in-feed"),
            false,
          );
          assert.equal(
            replacement.value.tasks.some(({ id }) => id === delayed.id),
            true,
          );
          console.log(
            JSON.stringify({
              move: moved.operation_position,
              inverse: reverted.operation_position,
              purge,
              earlierDeleteStatus: 422,
              oldGeneration,
              replacement: replacement.value.through,
            }),
          );
        } finally {
          release.resolve();
          await older?.catch(() => undefined);
          try {
            await Promise.all(readers.map((reader) => reader.stop()));
          } finally {
            http.close();
            await server.stop(true);
          }
        }
      });
    }),
  ),
);
