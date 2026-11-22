import assert from "node:assert/strict";
import { join } from "node:path";
import { CONTRACT_MAJOR } from "@todo/contract";
import { openStore } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { setupFeed, work } from "./feed-store.ts";

// Test-only: this marker and the latches below exist in this fixture and in no
// product build; packaged-profile-delete-fence.test.ts searches the server for them.
const latchMarker = "m65-test-only-profile-delete-admission-latch";
const directory = process.argv[2];
if (!directory) throw new Error("Expected fixture scratch directory");

type Json = Record<string, unknown> & { [key: string]: any };

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const store = yield* openStore({
        path: join(directory, "todo.db"),
        walByteLimit: 64 * 1024 * 1024,
      });
      const fixture = yield* Effect.promise(() => setupFeed(store));
      const writeAdmitted = Promise.withResolvers<number>();
      const writeRelease = Promise.withResolvers<void>();
      const deleteAdmitted = Promise.withResolvers<void>();
      const deleteRelease = Promise.withResolvers<void>();
      let heldTitle: string | undefined;
      let holdDeletion = false;
      const instrumented = {
        ...fixture.authority,
        async append(...args: Parameters<typeof fixture.authority.append>) {
          const [input] = args;
          if (
            input.command.kind === "CreateTask" &&
            input.command.title === heldTitle
          ) {
            writeAdmitted.resolve(input.generation);
            await writeRelease.promise;
          }
          return fixture.authority.append(...args);
        },
        async deleteProfile(
          ...args: Parameters<typeof fixture.authority.deleteProfile>
        ) {
          if (holdDeletion) {
            deleteAdmitted.resolve();
            await deleteRelease.promise;
          }
          return fixture.authority.deleteProfile(...args);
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
      ): Promise<Json> => {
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
        const body = (await reply.json()) as Json;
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
      const maxSeq = () => store.readCut(() => null).marker.seq;
      const taskTitles = async () =>
        ((await call("GET", path(), 200)) as unknown as Json[])
          .map(({ title }) => title as string)
          .sort();
      const snapshotList = async () =>
        (await call("GET", "/snapshots", 200)) as Json;
      const within = <A>(promise: Promise<A>, what: string) =>
        Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            const timeout = AbortSignal.timeout(6000);
            timeout.addEventListener(
              "abort",
              () => reject(new Error(`${what} was never admitted`)),
              { once: true },
            );
          }),
        ]);

      const facts: Record<string, unknown> = {};
      yield* Effect.promise(async () => {
        let held: Promise<unknown> | undefined;
        try {
          await call("POST", path(), 200, { title: "kept one" });
          await call("POST", path(), 200, { title: "kept two" });

          // Case A: a Task write on the Profile is admitted and held; the deletion runs; the write is released.
          heldTitle = "held write";
          held = call("POST", path(), 404, { title: heldTitle });
          void held.catch(() => undefined);
          const generation = await within(
            writeAdmitted.promise,
            "The held write",
          );
          const deleted = await call("DELETE", `/profiles/${work}`, 200, {
            with_tasks: true,
            dry_run: false,
          });
          const afterDeletion = maxSeq();
          writeRelease.resolve();
          const refused = await held;
          facts.caseA = {
            generation,
            deleted,
            refusedBody: refused,
            seqAfterDeletion: afterDeletion,
            seqAfterRelease: maxSeq(),
            rowsAfterRelease: store.readCut((reader) =>
              reader.all(
                "SELECT count(*) AS n FROM tasks WHERE profile_id = ? AND json_extract(payload, '$.title') = ?",
                work,
                "held write",
              ),
            ).value,
          };
          // The Snapshot of that deletion is the state before it: the held write is not in it.
          // The clock is frozen here, so Snapshots tie on time: pick the one this deletion took.
          const named = async (seq: number) =>
            ((await snapshotList()).snapshots as Json[]).find(
              (manifest) =>
                manifest.reason === "before Profile delete work" &&
                manifest.seq === seq,
            ) as Json;
          const first = await named(afterDeletion - 3);
          const restore = await call(
            "POST",
            `/snapshots/${first.id}/restore`,
            200,
            {
              dry_run: false,
            },
          );
          facts.caseAFirst = {
            reason: first.reason,
            seq: first.seq,
            counts: first.task_counts,
            restoredCounts: restore.task_counts,
            titlesAfterRestore: await taskTitles(),
          };

          // Case B: the deletion is admitted and held; a Task write on the Profile commits; the deletion is released.
          holdDeletion = true;
          const deleting = call("DELETE", `/profiles/${work}`, 200, {
            with_tasks: true,
            dry_run: false,
          });
          void deleting.catch(() => undefined);
          await within(deleteAdmitted.promise, "The held deletion");
          const raced = await call("POST", path(), 200, {
            title: "raced write",
          });
          const seqBefore = maxSeq();
          deleteRelease.resolve();
          const report = await deleting;
          const snapshot = await named(seqBefore);
          facts.caseB = {
            raced: { id: raced.id, title: raced.title },
            seqBeforeRelease: seqBefore,
            report,
            snapshot: {
              reason: snapshot.reason,
              seq: snapshot.seq,
              counts: snapshot.task_counts,
            },
          };
          const restoredB = await call(
            "POST",
            `/snapshots/${snapshot.id}/restore`,
            200,
            { dry_run: false },
          );
          const back = (await call("GET", path(), 200)) as unknown as Json[];
          facts.caseBRestore = {
            counts: restoredB.task_counts,
            titles: back.map(({ title }) => title as string).sort(),
            racedBack: back
              .filter(({ id }) => id === raced.id)
              .map(({ id, title }) => ({ id, title })),
          };
          console.log(JSON.stringify(facts));
        } finally {
          writeRelease.resolve();
          deleteRelease.resolve();
          await held?.catch(() => undefined);
          http.close();
          await server.stop(true);
        }
      });
    }),
  ),
);
