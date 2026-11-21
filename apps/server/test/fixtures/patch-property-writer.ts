import assert from "node:assert/strict";
import { TaskId, Version } from "@todo/domain";
import type { Store } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { foreign, setupFeed, take, work } from "./feed-store.ts";
import {
  compareCut,
  fullCut,
  publicReader,
  routeRequest,
} from "./patch-property-client.ts";
import { waitUntil } from "./patch-property-order.ts";
import { appendCommand } from "./patch-property-scratch.ts";

export function writerCases(store: Store) {
  return Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    const http = yield* feedHttp(store, fixture);
    return yield* Effect.promise(async () => {
      const { credential, authority } = fixture;
      const a = TaskId.make("left");
      const b = TaskId.make("right");
      const version = Version.make(1);
      for (const id of [a, b]) {
        assert.equal(
          (
            await appendCommand(fixture, {
              kind: "CreateTask",
              id,
              title: id,
            })
          ).kind,
          "Committed",
        );
      }
      const initial = await fullCut(http, credential);
      assert.deepEqual(initial.value.dependencies, []);
      const publicClient = publicReader({
        credential,
        http: (request) => routeRequest(http, request),
      });
      const append = (command: Parameters<typeof appendCommand>[1]) =>
        appendCommand(fixture, command, { wake: http.wake.signal });
      const grant = fixture.open();
      const history = (id: TaskId) => {
        const read = authority.taskHistory({ profile: work, credential }, id);
        assert.equal(read.kind, "read");
        return read.value.map(
          ({ outcome, reason, from_version, to_version }) => [
            outcome,
            reason,
            from_version,
            to_version,
          ],
        );
      };
      try {
        await publicClient.waitFor(
          () => publicClient.publications.length === 1,
          "Writer Bootstrap",
        );
        const [left, right] = await Promise.all([
          append({
            kind: "AddDependency",
            dependent_id: a,
            blocker_id: b,
            expectedVersion: version,
          }),
          append({
            kind: "AddDependency",
            dependent_id: b,
            blocker_id: a,
            expectedVersion: version,
          }),
        ]);
        assert.equal(left.kind, "Committed");
        assert.equal(right.kind, "Refused");
        assert.equal(right.reason, "dependency_cycle");
        assert.equal(left.task.version, 2);
        const edges = await fullCut(http, credential);
        assert.deepEqual(
          edges.value.dependencies.map((edge) => [
            edge.dependent_id,
            edge.blocker_id,
          ]),
          [[a, b]],
        );
        await publicClient.waitFor(
          () => publicClient.publications.length >= 2,
          "one accepted competing edge",
        );
        compareCut(
          publicClient.publications[1],
          edges.value,
          "opposing Dependency proposals",
        );
        assert.deepEqual(history(b), [
          ["committed", null, null, 1],
          ["committed", null, 1, 2],
          ["rejected", "dependency_cycle", 1, null],
        ]);
        assert.equal(edges.value.tasks.find(({ id }) => id === b)?.version, 1);

        const [edit, stale] = await Promise.all([
          append({
            kind: "EditTask",
            id: b,
            expectedVersion: version,
            changes: { title: "accepted Writer edit" },
          }),
          append({
            kind: "EditTask",
            id: b,
            expectedVersion: version,
            changes: { title: "stale edit" },
          }),
        ]);
        assert.equal(edit.kind, "Committed");
        assert.equal(stale.kind, "Conflict");
        assert.equal(stale.latest?.title, "accepted Writer edit");
        assert.equal(stale.latest?.version, 2);
        const common = await fullCut(http, credential);
        assert.deepEqual(common.value.through, edit.position);
        await publicClient.waitFor(
          () => publicClient.publications.length >= 3,
          "single accepted same-Version edit",
        );
        compareCut(
          publicClient.publications[2],
          common.value,
          "same-Version edits",
        );
        assert.deepEqual(history(b), [
          ["committed", null, null, 1],
          ["committed", null, 1, 2],
          ["rejected", "dependency_cycle", 1, null],
          ["committed", null, 1, 2],
          ["rejected", "conflict", 1, null],
        ]);

        // A foreign commit and a rejected local attempt advance only this reader's scan watermark.
        const foreignWrite = await appendCommand(
          fixture,
          {
            kind: "CreateTask",
            id: TaskId.make("other-profile"),
            title: "foreign tail",
          },
          { profile: foreign, wake: http.wake.signal },
        );
        assert.equal(foreignWrite.kind, "Committed");
        const last = await append({
          kind: "EditTask",
          id: b,
          expectedVersion: version,
          changes: { title: "rejected tail" },
        });
        assert.equal(last.kind, "Conflict");
        const batch = take(
          authority.feed.batch(grant.grant, {
            after: common.value.through.seq,
            publicGeneration: "initial",
          }),
        );
        assert.equal(batch.kind, "batch");
        assert.deepEqual(batch.entries, []);
        assert.equal(batch.scannedThrough, last.seq);
        assert.deepEqual(batch.position.through, foreignWrite.position);
        const differentCut = await fullCut(http, credential);
        const { cursor, through, ...facts } = differentCut.value;
        assert.notEqual(cursor, common.value.cursor);
        assert.deepEqual(through, foreignWrite.position);
        const {
          cursor: _cursor,
          through: _through,
          ...commonFacts
        } = common.value;
        assert.deepEqual(facts, commonFacts);
        http.wake.signal();
        await waitUntil(
          () => http.wake.waiting === 1,
          "subscriber back at tail wait",
        );
        assert.equal(publicClient.publications.length, 3);
        compareCut(
          publicClient.sync.getSnapshot(),
          common.value,
          "unchanged scoping after tail",
        );

        const follow = await append({
          kind: "EditTask",
          id: a,
          expectedVersion: Version.make(2),
          changes: { title: "next common cut" },
        });
        assert.equal(follow.kind, "Committed");
        const final = await fullCut(http, credential);
        assert.deepEqual(final.value.through, follow.position);
        await publicClient.waitFor(
          () => publicClient.publications.length >= 4,
          "next common cut",
        );
        compareCut(
          publicClient.publications[3],
          final.value,
          "next common cut after tail",
        );
        assert.equal(publicClient.publications.length, 4);
        return {
          case: "writer",
          accepted: [left.seq, edit.seq],
          rejected: [right.seq, stale.seq, last.seq],
          scan: batch.scannedThrough,
          common: follow.seq,
        };
      } finally {
        grant.close();
        await publicClient.stop();
      }
    });
  });
}
