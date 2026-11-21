import { it } from "@effect/vitest";
import {
  Bootstrap,
  Cursor,
  OperationPosition,
  Patch,
  ProfileCatalog,
  SyncEnvelope,
} from "@todo/contract";
import { Schema } from "effect";
import { expect } from "vitest";
import {
  bootstrap,
  catalog,
  deletedTask,
  deletion,
  draft,
  edge,
  emptyChanges,
  finalRead,
  newZone,
  nextDay,
  replacement,
  unchanged,
} from "./fixtures.ts";

const decodeBootstrap = Schema.decodeUnknownSync(Bootstrap);
const decodePatch = Schema.decodeUnknownSync(Patch);
const decodeEnvelope = Schema.decodeUnknownSync(SyncEnvelope);
const encodeEnvelope = Schema.encodeSync(SyncEnvelope);

it("round-trips a Bootstrap and two linked sparse Patches", () => {
  const initial = decodeBootstrap(bootstrap);
  const first = decodePatch(deletion);
  const second = decodePatch(unchanged);

  expect([first.predecessor, second.predecessor]).toEqual([
    initial.cursor,
    first.cursor,
  ]);
  expect([initial.through.seq, first.through.seq, second.through.seq]).toEqual([
    2, 7, 12,
  ]);
  const refusedAttempt = { outcome: "rejected", seq: 5 };
  expect([first.through.seq, second.through.seq]).not.toContain(
    refusedAttempt.seq,
  );
  expect(second.catalog).toBeUndefined();
  expect([second.tasks, second.dependencies, second.graph]).toEqual([
    { upserted: [], removed: [] },
    { added: [], removed: [] },
    { upserted: [], removed: [] },
  ]);
  expect(
    [initial, first, second].map((value) => encodeEnvelope(value)),
  ).toEqual([bootstrap, deletion, unchanged]);
  expect(
    [bootstrap, deletion, unchanged].map((value) => decodeEnvelope(value)),
  ).toEqual([initial, first, second]);
});

it("matches the literal post-delete read after replay at the same clock", () => {
  const initial = decodeBootstrap(bootstrap);
  const first = decodePatch(deletion);
  const second = decodePatch(unchanged);

  expect({
    ...initial,
    cursor: second.cursor,
    through: second.through,
    view_clock: second.view_clock,
    tasks: initial.tasks.filter(
      (task) => !first.tasks.removed.includes(task.id),
    ),
    dependencies: initial.dependencies.filter(
      (edge) =>
        !first.dependencies.removed.some(
          (removed) =>
            removed.dependent_id === edge.dependent_id &&
            removed.blocker_id === edge.blocker_id,
        ),
    ),
    graph: first.graph.upserted,
    catalog: second.catalog ?? first.catalog ?? initial.catalog,
  }).toEqual(decodeBootstrap(finalRead));
});

it("round-trips a day rollover and same-date zone rollover at the same cut", () => {
  const initial = decodeBootstrap(bootstrap);
  const day = decodePatch(nextDay);
  const zone = decodePatch(newZone);

  expect([day, zone].map((value) => encodeEnvelope(value))).toEqual([
    nextDay,
    newZone,
  ]);
  expect([day.through, zone.through]).toEqual([
    initial.through,
    initial.through,
  ]);
  expect([day.predecessor, zone.predecessor]).toEqual([
    initial.cursor,
    day.cursor,
  ]);
  expect(new Set([initial.cursor, day.cursor, zone.cursor]).size).toBe(3);
  expect([day.view_clock.day, zone.view_clock.day]).toEqual([
    "2025-06-08",
    "2025-06-08",
  ]);
  expect([day.view_clock.time_zone, zone.view_clock.time_zone]).toEqual([
    "UTC",
    "America/Bogota",
  ]);
  expect({
    ...initial,
    cursor: zone.cursor,
    view_clock: zone.view_clock,
    catalog: zone.catalog,
  }).toEqual(
    decodeBootstrap({
      ...bootstrap,
      cursor: "cut-gold",
      view_clock: {
        now: "2025-06-08T12:00:00Z",
        day: "2025-06-08",
        time_zone: "America/Bogota",
      },
      catalog: {
        ...catalog,
        counts: { all: 2, today: 1, overdue: 1, scheduled: 0, inbox: 1 },
        views: {
          ...catalog.views,
          today: [
            { name: "Overdue", task_ids: ["draft"] },
            { name: "Due today", task_ids: [] },
            { name: "Scheduled today", task_ids: [] },
          ],
          overdue: [{ name: "Overdue", task_ids: ["draft"] }],
        },
      },
    }),
  );
});

it("requires a nonempty string Cursor and rejects public through as a Cursor", () => {
  const decodeCursor = Schema.decodeUnknownSync(Cursor);
  expect(decodeCursor("opaque/to/the/client")).toBe("opaque/to/the/client");
  expect(() => decodeCursor("")).toThrow();
  expect(() => decodeCursor(bootstrap.through)).toThrow();
});

it("requires a view clock even for an empty Patch", () => {
  const { view_clock: patchClock, ...patch } = unchanged;
  const { view_clock: bootstrapClock, ...initial } = bootstrap;
  expect(patchClock).toEqual(bootstrapClock);
  expect(() => decodePatch(patch)).toThrow();
  expect(() => decodeBootstrap(initial)).toThrow();
});

it("rejects an invalid IANA zone", () => {
  expect(() =>
    decodePatch({
      ...unchanged,
      view_clock: { ...unchanged.view_clock, time_zone: "Not/AZone" },
    }),
  ).toThrow();
});

it("requires a different successor Cursor", () => {
  expect(() => decodePatch({ ...unchanged, cursor: "cut-yellow" })).toThrow();
});

it("rejects a deleted Task in Bootstrap", () => {
  expect(() =>
    decodeBootstrap({ ...bootstrap, tasks: [deletedTask] }),
  ).toThrow();
});

it("rejects a deleted Task upsert or object in the removal list", () => {
  expect(() =>
    decodePatch({
      ...deletion,
      tasks: { upserted: [deletedTask], removed: ["draft"] },
    }),
  ).toThrow();
  expect(() =>
    decodePatch({
      ...deletion,
      tasks: { upserted: [], removed: [deletedTask] },
    }),
  ).toThrow();
});

it("requires the c15 group order and retains the supplied Task order", () => {
  const decodeCatalog = Schema.decodeUnknownSync(ProfileCatalog);
  expect(
    decodeCatalog({
      ...catalog,
      views: {
        ...catalog.views,
        all: [
          { name: "P1", task_ids: ["draft-z", "draft-a"] },
          { name: "P2", task_ids: [] },
          { name: "P3", task_ids: [] },
          { name: "P4", task_ids: [] },
        ],
      },
      dependency_order: ["draft-z", "draft-a"],
      lightest_first: ["draft-a", "draft-z"],
    }),
  ).toMatchObject({
    views: {
      all: [
        { name: "P1", task_ids: ["draft-z", "draft-a"] },
        ...catalog.views.all.slice(1).map((row) => ({ ...row, task_ids: [] })),
      ],
    },
    dependency_order: ["draft-z", "draft-a"],
    lightest_first: ["draft-a", "draft-z"],
  });
  expect(() =>
    decodeCatalog({
      ...catalog,
      views: { ...catalog.views, today: [...catalog.views.today].reverse() },
    }),
  ).toThrow();
});

it("requires the complete Catalog when a Patch supplies it", () => {
  const { views, ...partial } = deletion.catalog;
  expect(views.inbox).toEqual([{ name: "Inbox", task_ids: ["publish"] }]);
  expect(() =>
    decodePatch({
      ...deletion,
      catalog: partial,
    }),
  ).toThrow();
});

const personalProfile = {
  ...catalog.profile,
  id: "personal",
  name: "Personal",
};
const personalTask = { ...draft, profile_id: "personal" };
const personalEdge = { ...edge, profile_id: "personal" };
const personalProject = { ...catalog.projects[0], profile_id: "personal" };
const personalTag = { ...catalog.tags[0], profile_id: "personal" };
const otherCatalog = {
  ...catalog,
  profile: personalProfile,
  projects: [personalProject],
  tags: [personalTag],
};
const personalBootstrap = {
  ...bootstrap,
  profile_id: personalProfile.id,
  tasks: bootstrap.tasks.map((task) => ({
    ...task,
    profile_id: personalProfile.id,
  })),
  dependencies: [personalEdge],
  catalog: otherCatalog,
};
const inconsistentCatalogs = [
  { ...catalog, profile: personalProfile },
  { ...catalog, projects: [personalProject] },
  { ...catalog, tags: [personalTag] },
];
const profileMismatch = "Every Profile id must match the envelope's profile_id";

it("rejects a mixed-Profile Bootstrap at the public boundary", () => {
  const personal = decodeBootstrap(personalBootstrap);
  const work = decodeBootstrap(bootstrap);
  for (const fields of [
    { tasks: [personalTask] },
    { dependencies: [personalEdge] },
    ...inconsistentCatalogs.map((catalog) => ({ catalog })),
  ]) {
    expect(() => decodeBootstrap({ ...bootstrap, ...fields })).toThrow(
      profileMismatch,
    );
  }
  expect(() =>
    Schema.encodeSync(Bootstrap)({ ...work, profile_id: personal.profile_id }),
  ).toThrow(profileMismatch);
});

it("rejects a mixed-Profile Patch at the public boundary", () => {
  for (const fields of [
    { tasks: { upserted: [personalTask], removed: [] } },
    { dependencies: { added: [personalEdge], removed: [] } },
    { dependencies: { added: [], removed: [personalEdge] } },
    ...inconsistentCatalogs.map((catalog) => ({ catalog })),
  ]) {
    expect(() => decodePatch({ ...deletion, ...fields })).toThrow(
      profileMismatch,
    );
  }
  const work = decodePatch(deletion);
  expect(() =>
    Schema.encodeSync(Patch)({
      ...work,
      catalog: decodeBootstrap(personalBootstrap).catalog,
    }),
  ).toThrow(profileMismatch);
});

it("keeps all four Reset reasons and encodes only kind and reason", () => {
  for (const reason of [
    "generation_changed",
    "replay_expired",
    "cursor_invalid",
    "scope_changed",
  ]) {
    const value = { kind: "reset", reason };
    expect(encodeEnvelope(decodeEnvelope(value))).toEqual(value);
  }
  expect(
    encodeEnvelope(
      decodeEnvelope({
        kind: "reset",
        reason: "cursor_invalid",
        cursor: "submitted",
      }),
    ),
  ).toEqual({ kind: "reset", reason: "cursor_invalid" });
  expect(() => decodeEnvelope({ kind: "reset", reason: "unknown" })).toThrow();
});

it("accepts zero read cuts but only a rollover-shaped Patch at zero", () => {
  const through = { generation: "generation-A", seq: 0 };
  const noTasks = {
    ...catalog,
    projects: [],
    tags: [],
    counts: { all: 0, today: 0, overdue: 0, scheduled: 0, inbox: 0 },
    views: {
      all: [
        { name: "P1", task_ids: [] },
        { name: "P2", task_ids: [] },
        { name: "P3", task_ids: [] },
        { name: "P4", task_ids: [] },
      ],
      today: [
        { name: "Overdue", task_ids: [] },
        { name: "Due today", task_ids: [] },
        { name: "Scheduled today", task_ids: [] },
      ],
      overdue: [{ name: "Overdue", task_ids: [] }],
      scheduled: [{ name: "Scheduled", task_ids: [] }],
      inbox: [{ name: "Inbox", task_ids: [] }],
    },
    dependency_order: [],
    lightest_first: [],
  };
  const initial = decodeBootstrap({
    ...bootstrap,
    through,
    tasks: [],
    dependencies: [],
    graph: [],
    catalog: noTasks,
  });
  const rollover = decodePatch({ ...nextDay, through, catalog: noTasks });
  expect([initial.through, rollover.through]).toEqual([through, through]);
  expect([rollover.tasks, rollover.dependencies, rollover.graph]).toEqual([
    emptyChanges.tasks,
    emptyChanges.dependencies,
    emptyChanges.graph,
  ]);
  expect(() => decodePatch({ ...unchanged, through })).toThrow();
  expect(() => decodePatch({ ...deletion, through })).toThrow();
  expect(() =>
    decodeBootstrap({ ...bootstrap, through: { ...through, seq: -1 } }),
  ).toThrow();
});

it("still rejects position zero in a write acknowledgement", () => {
  expect(() =>
    Schema.decodeUnknownSync(OperationPosition)({
      generation: "generation-A",
      seq: 0,
    }),
  ).toThrow();
});

it("uses a replacement Bootstrap to settle known writes in its Generation", () => {
  const read = decodeBootstrap(replacement);
  const decodePosition = Schema.decodeUnknownSync(OperationPosition);
  const acknowledged = decodePosition({ generation: "generation-B", seq: 13 });
  const atCut = decodePosition({ generation: "generation-B", seq: 14 });
  const later = decodePosition({ generation: "generation-B", seq: 15 });
  const priorGeneration = decodePosition({
    generation: "generation-A",
    seq: 7,
  });

  function outcome(position: OperationPosition | undefined) {
    if (
      position === undefined ||
      position.generation !== read.through.generation
    )
      return "check History";
    return position.seq <= read.through.seq ? "settled" : "pending";
  }

  expect(
    [acknowledged, atCut, later, priorGeneration, undefined].map(outcome),
  ).toEqual([
    "settled",
    "settled",
    "pending",
    "check History",
    "check History",
  ]);
});
