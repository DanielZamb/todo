import assert from "node:assert/strict";
import { dependencyKey, type ProfileSnapshot } from "@todo/client-core";
import { TaskId, Version } from "@todo/domain";
import type { Store, TaskCommand } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { setupFeed, work } from "./feed-store.ts";
import { bootstrap } from "./feed-wire.ts";
import {
  actualPatch,
  compareCut,
  frameResponse,
  fullCut,
  publicReader,
  routeRequest,
} from "./patch-property-client.ts";
import { appendCommand } from "./patch-property-scratch.ts";

const A = TaskId.make("A");
const B = TaskId.make("B");
const C = TaskId.make("C");
const D = TaskId.make("D");
const U = TaskId.make("U");
const L = TaskId.make("L");
const E = TaskId.make("E");

function row(
  id: TaskId,
  ready: boolean,
  blockers: number,
  energy: number,
  unweighted = 0,
) {
  return {
    task_id: id,
    ready,
    blocked: blockers > 0,
    open_blocker_count: blockers,
    remaining_energy: { energy, unweighted },
  };
}

function pin(
  snapshot: ProfileSnapshot,
  expected: ReturnType<typeof row>,
  version: number,
) {
  assert.deepEqual(
    snapshot.graph.get(expected.task_id),
    expected,
    `literal graph ${expected.task_id}`,
  );
  assert.equal(
    snapshot.tasks.get(expected.task_id)?.version,
    version,
    `literal Version ${expected.task_id}`,
  );
}

export function literalProperty(store: Store, omitD: boolean) {
  return Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    const http = yield* feedHttp(store, fixture);
    return yield* Effect.promise(async () => {
      const { credential } = fixture;
      async function commit(command: TaskCommand) {
        const result = await appendCommand(fixture, command, {
          wake: http.wake.signal,
        });
        assert.equal(result.kind, "Committed");
        return result;
      }
      for (const [id, energy] of [
        [A, 1],
        [B, 2],
        [C, 3],
        [D, 4],
        [L, 5],
      ] as const)
        await commit({ kind: "CreateTask", id, title: id, energy });
      for (const id of [U, E])
        await commit({ kind: "CreateTask", id, title: id });
      for (const [dependent_id, blocker_id, expectedVersion] of [
        [B, A, 1],
        [C, A, 1],
        [D, B, 1],
        [D, C, 2],
        [U, D, 1],
        [E, L, 1],
      ] as const) {
        const result = await commit({
          kind: "AddDependency",
          dependent_id,
          blocker_id,
          expectedVersion: Version.make(expectedVersion),
        });
        assert.equal(result.task.version, expectedVersion + 1);
      }

      // Capture the exact Patch the public client will receive for A completing.
      const reader = await http.open("patches");
      try {
        const start = await fullCut(http, credential);
        assert.deepEqual((await bootstrap(reader)).value, start.value);
        await commit({
          kind: "TransitionTask",
          id: A,
          action: "complete",
          expectedVersion: Version.make(1),
        });
        const frame = await reader.frame();
        const patch = actualPatch(frame);
        assert.equal(patch.predecessor, start.value.cursor);
        assert.deepEqual(
          patch.graph.upserted.filter((entry) => entry.task_id === D),
          [row(D, false, 2, 9)],
        );
        const expected = await fullCut(http, credential);
        // Mutate only the named downstream row in the actual SSE data line.
        const wire = omitD
          ? frame.raw.replace(frame.data, () =>
              JSON.stringify({
                ...patch,
                graph: {
                  ...patch.graph,
                  upserted: patch.graph.upserted.filter(
                    (entry) => entry.task_id !== D,
                  ),
                },
              }),
            )
          : frame.raw;
        const resumed = Promise.withResolvers<void>();
        const consumer = publicReader({
          credential,
          async http(request) {
            const cursor = request.headers.get("last-event-id");
            if (cursor === null) return frameResponse(start.wire);
            assert.equal(cursor, start.value.cursor);
            await resumed.promise;
            return frameResponse(wire);
          },
        });
        try {
          await consumer.waitFor(
            () => consumer.publications.length === 1,
            "literal initial",
          );
          const before = consumer.sync.getSnapshot();
          assert(before);
          pin(before, row(A, true, 0, 1), 1);
          pin(before, row(B, false, 1, 3), 2);
          pin(before, row(C, false, 1, 4), 2);
          pin(before, row(D, false, 2, 10), 3);
          pin(before, row(U, false, 1, 10, 1), 2);
          pin(before, row(E, false, 1, 5, 1), 2);
          assert.deepEqual(before.catalog.views.all, [
            { name: "P1", task_ids: [] },
            { name: "P2", task_ids: [] },
            { name: "P3", task_ids: ["A", "B", "C", "D", "E", "L", "U"] },
            { name: "P4", task_ids: [] },
          ]);
          resumed.resolve();
          await consumer.waitFor(
            () => consumer.publications.length >= 2,
            "literal completing A",
          );
          const after = consumer.publications[1];
          compareCut(after, expected.value, "complete A");
          assert(after);
          pin(after, row(A, false, 0, 0), 2);
          pin(after, row(B, true, 0, 2), 2);
          pin(after, row(C, true, 0, 3), 2);
          pin(after, row(D, false, 2, 9), 3);
          pin(after, row(U, false, 1, 9, 1), 2);
          assert.deepEqual(after.catalog.views.inbox, [
            { name: "Inbox", task_ids: ["B", "C", "D", "E", "L", "U"] },
          ]);
        } finally {
          resumed.resolve();
          await consumer.stop();
        }
      } finally {
        await reader.cancel();
      }

      const publicClient = publicReader({
        credential,
        http: (request) => routeRequest(http, request),
      });
      try {
        await publicClient.waitFor(
          () => publicClient.publications.length === 1,
          "literal ongoing Bootstrap",
        );
        async function publish(command: TaskCommand) {
          const result = await commit(command);
          const full = await fullCut(http, credential);
          await publicClient.waitFor(
            () => publicClient.sync.getSnapshot()?.cursor === full.value.cursor,
            command.kind,
          );
          const snapshot = publicClient.sync.getSnapshot();
          compareCut(snapshot, full.value, command.kind);
          assert(snapshot);
          return { result, snapshot };
        }
        await publish({
          kind: "TransitionTask",
          id: A,
          action: "reopen",
          expectedVersion: Version.make(2),
        });
        const cancelled = await publish({
          kind: "TransitionTask",
          id: B,
          action: "cancel",
          expectedVersion: Version.make(2),
        });
        pin(cancelled.snapshot, row(D, false, 1, 8), 3);
        const terminated = await publish({
          kind: "TransitionTask",
          id: C,
          action: "cancel",
          expectedVersion: Version.make(2),
        });
        pin(terminated.snapshot, row(A, true, 0, 1), 3);
        pin(terminated.snapshot, row(D, true, 0, 4), 3);
        const deleted = await publish({
          kind: "DeleteTask",
          id: L,
          expectedVersion: Version.make(1),
          with_dependencies: true,
        });
        assert.equal(deleted.result.task.version, 2);
        assert.equal(deleted.snapshot.tasks.has(L), false);
        assert.equal(deleted.snapshot.graph.has(L), false);
        assert.equal(
          deleted.snapshot.dependencies.has(
            dependencyKey({ dependent_id: E, blocker_id: L }),
          ),
          false,
        );
        assert.equal(deleted.snapshot.catalog.profile.id, work);
        pin(deleted.snapshot, row(E, true, 0, 0, 1), 3);
      } finally {
        await publicClient.stop();
      }
      return {
        case: "literal",
        diamond: [10, 9],
        dependentVersion: 3,
        terminated: 4,
        deleted: ["L", "E", 3],
      };
    });
  });
}
