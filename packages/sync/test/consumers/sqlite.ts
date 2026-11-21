import assert from "node:assert/strict";
import { Patch } from "@todo/contract";
import { DependencyEdge, Profile, Task } from "@todo/domain";
import { OpLogEntry } from "@todo/domain/history";
import { decodeSpanSample, measureSpan, type SpanSample } from "@todo/profiler";
import {
  loadPackagedEngine,
  openStore,
  readProjects,
  readPublicPosition,
  readTags,
  type Store,
} from "@todo/store";
import {
  advanceProfile,
  buildPatch,
  type CutPosition,
  deriveProfile,
  type ProfileCut,
  replayOperation,
} from "@todo/sync";
import { Effect, Schema } from "effect";
import {
  bootstrap,
  deletion,
  finalRead,
  newZone,
  nextDay,
  unchanged,
} from "../../../contract/test/sync/fixtures.ts";
import { cut, profile } from "../fixtures.ts";
import { cursor, keyedProjection, observePatch } from "../replay-fixtures.ts";
import { wireExample } from "../wire-example.ts";
import {
  appendTime,
  deleteTime,
  seedProfiles,
  writeHistory,
} from "./sqlite-history.ts";

const databasePath = process.argv[2];
if (!databasePath) throw new Error("Expected scratch database path");
const path = databasePath;
const engine = loadPackagedEngine();

function useStore<A>(run: (store: Store) => A | Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({
          path,
          walByteLimit: 4 * 1024 * 1024,
        });
        return yield* Effect.promise(async () => await run(store));
      }),
    ),
  );
}

const decodeEntryRow = Schema.decodeUnknownSync(
  Schema.Struct({
    ...OpLogEntry.members[0].fields,
    outcome: Schema.Literals(["committed", "rejected"]),
    reason: Schema.NullOr(Schema.String),
    event: Schema.fromJsonString(Schema.Unknown),
  }),
);
const decodeEntry = Schema.decodeUnknownSync(OpLogEntry);
const decodeTaskRow = Schema.decodeUnknownSync(
  Schema.Struct({ payload: Schema.fromJsonString(Task) }),
);
const decodeProfile = Schema.decodeUnknownSync(Profile);
const decodeDependency = Schema.decodeUnknownSync(DependencyEdge);
const decodePatch = Schema.decodeUnknownSync(Patch, {
  onExcessProperty: "error",
});

const spans: { phase: string; sample: SpanSample }[] = [];
function measured<A>(phase: "replay" | "derive" | "diff", run: () => A): A {
  return measureSpan(run, (interval) => {
    const sample = decodeSpanSample({
      stage: phase === "replay" ? "domain" : "projection",
      outcome: "completed",
      ...interval,
    });
    if (sample._tag === "Some") spans.push({ phase, sample: sample.value });
  });
}

async function run() {
  assert.deepEqual(wireExample(), {
    seed: bootstrap,
    removed: deletion,
    empty: unchanged,
    final: finalRead,
    rollover: nextDay,
    zoneRollover: newZone,
  });

  const start = await useStore(
    (store) => store.readCut((lease) => readPublicPosition(lease)).value,
  );
  seedProfiles(path);
  await useStore(writeHistory);
  const history = await useStore((store) =>
    store.readCut((lease) => ({
      through: readPublicPosition(lease),
      entries: lease
        .all(
          "SELECT seq, actor, profile, from_version, to_version, outcome, reason, event FROM op_log ORDER BY seq",
        )
        .map((row) => decodeEntry(decodeEntryRow(row))),
    })),
  );

  const patches = new Map<number, Patch>();
  const skipped: number[] = [];
  let previous: ProfileCut = cut();
  let position: CutPosition = {
    cursor: cursor("scratch-0"),
    through: start,
  };
  let observed = keyedProjection(deriveProfile(previous));
  for (const entry of history.value.entries) {
    const stepped = advanceProfile({
      cut: previous,
      position,
      entry,
      generation: history.value.through.generation,
      cursor: cursor(`scratch-${entry.seq}`),
    });
    const replayed = measured("replay", () => replayOperation(previous, entry));
    if (replayed.kind === "skipped") {
      assert.deepEqual(stepped, { kind: "skipped" });
      skipped.push(entry.seq);
      continue;
    }
    if (replayed.kind !== "applied" || stepped.kind !== "patch")
      throw new Error("Unexpected replay boundary");
    const next = { ...stepped.facts, view_clock: previous.view_clock };
    const before = measured("derive", () => deriveProfile(previous));
    const after = measured("derive", () => deriveProfile(next));
    const projected = measured("diff", () =>
      buildPatch({
        before: {
          ...before,
          cursor: position.cursor,
          through: position.through,
        },
        after: {
          ...after,
          cursor: stepped.patch.cursor,
          through: stepped.patch.through,
        },
      }),
    );
    assert.deepEqual(projected, stepped.patch);
    assert.deepEqual(stepped.facts, replayed.facts);
    const wire = decodePatch(stepped.patch);
    assert.equal(wire.through.seq, entry.seq);
    assert.equal(wire.predecessor, position.cursor);
    patches.set(entry.seq, wire);
    observed = observePatch(observed, wire);
    position = wire;
    previous = next;
  }
  const read = await useStore((store) =>
    store.readCut((lease) => ({
      profile: decodeProfile(
        lease.all("SELECT * FROM profiles WHERE id = ?", profile.id)[0],
      ),
      tasks: lease
        .all("SELECT payload FROM tasks WHERE profile_id = ?", profile.id)
        .map((row) => decodeTaskRow(row).payload),
      dependencies: lease
        .all("SELECT * FROM task_dependencies WHERE profile_id = ?", profile.id)
        .map((row) => decodeDependency(row)),
      projects: readProjects(lease, profile.id),
      tags: readTags(lease, profile.id),
      series: [],
      view_clock: previous.view_clock,
    })),
  );
  const full = deriveProfile(read.value);
  assert.deepEqual(history.marker, { generation: 1, seq: 11 });
  assert.deepEqual(read.marker, history.marker);
  assert.deepEqual(position.through, { generation: "initial", seq: 11 });
  assert.deepEqual(observed, keyedProjection(full));
  assert.deepEqual(
    keyedProjection(deriveProfile(previous)),
    keyedProjection(full),
  );

  assert.deepEqual(skipped, [5, 6]);
  assert.deepEqual([...patches.keys()], [1, 2, 3, 4, 7, 8, 9, 10, 11]);
  const created = patches.get(1)?.tasks.upserted[0];
  assert.ok(created);
  assert.equal(created.external_id, "fixture-a");
  assert.deepEqual(created.attachments, [
    {
      id: created.attachments?.[0]?.id,
      kind: "link",
      url: "https://example.test/notes",
      label: "Notes",
      added_at: appendTime,
    },
  ]);
  assert.equal("row_version" in created, false);
  assert.equal("attachments" in (observed.tasks.B ?? {}), false);
  assert.deepEqual(observed.tasks.D?.attachments, []);
  assert.equal(observed.tasks.D?.external_id, null);
  assert.equal(patches.get(7)?.predecessor, "scratch-4");
  assert.deepEqual(
    patches
      .get(7)
      ?.graph.upserted.map((row) => [
        row.task_id,
        row.ready,
        row.blocked,
        row.remaining_energy.energy,
      ]),
    [
      ["A", false, false, 0],
      ["B", true, false, 2],
      ["C", true, false, 3],
      ["D", false, true, 9],
    ],
  );
  assert.deepEqual(
    patches.get(7)?.tasks.upserted[0]?.attachments,
    created.attachments,
  );
  const edit = patches.get(8);
  assert.ok(edit);
  assert.equal("catalog" in edit, false);
  assert.deepEqual(edit.graph, { upserted: [], removed: [] });
  const deleted = patches.get(9);
  assert.ok(deleted);
  assert.deepEqual(deleted.tasks.removed, ["A"]);
  assert.deepEqual(
    deleted.tasks.upserted.map((row) => [row.id, row.version, row.updated_at]),
    [
      ["B", 2, deleteTime],
      ["C", 3, deleteTime],
    ],
  );
  assert.deepEqual(deleted.dependencies.removed, [
    { profile_id: "work", dependent_id: "B", blocker_id: "A" },
    { profile_id: "work", dependent_id: "C", blocker_id: "A" },
  ]);
  assert.deepEqual(full.catalog.views.today, [
    { name: "Overdue", task_ids: [] },
    { name: "Due today", task_ids: ["B", "C"] },
    { name: "Scheduled today", task_ids: [] },
  ]);
  assert.deepEqual(full.catalog.views.all[1], {
    name: "P2",
    task_ids: ["B", "C", "D"],
  });
  assert.deepEqual(full.catalog.dependency_order, ["B", "C", "D"]);
  assert.deepEqual(full.catalog.lightest_first, ["B", "C", "D"]);
  assert.deepEqual(
    full.catalog.projects.map((row) => [row.name, row.open_task_count]),
    [["Retained 2", 0]],
  );
  assert.deepEqual(
    full.catalog.tags.map((row) => [row.name, row.open_task_count]),
    [["retained", 0]],
  );
  assert.deepEqual(
    full.tasks.map((row) => [row.id, row.version]),
    [
      ["B", 2],
      ["C", 5],
      ["D", 1],
    ],
  );

  assert.equal(spans.length, 38);
  console.log(
    JSON.stringify({
      engine,
      marker: read.marker,
      skipped,
      patches: [...patches.values()],
      full,
      spans,
    }),
  );
}

await run();
