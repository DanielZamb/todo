import { expect, it } from "@effect/vitest";
import {
  applyProfilePatch,
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type Bootstrap, type Patch, Task } from "@todo/contract";
import { listSignals } from "../tasks/list-signals.ts";
import {
  type ListContext,
  latestCallback,
  rowPropsFor,
  sameRowProps,
} from "../tasks/row-props.ts";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { idleWriteState } from "../tasks/task-write.ts";
import { displayedSearchResult } from "./task-search.tsx";
import {
  type CatalogQuery,
  type CatalogSearchResult,
  type RetainedRows,
  retainRows,
  type SearchPublication,
  searchViewState,
} from "./use-search-results.ts";

const at = "2026-11-13T15:00:00Z";
const taskId = (value: string) => Task.fields.id.make(value);
const profile = (value: string) => Task.fields.profile_id.make(value);
const viewClock = {
  now: at,
  day: "2026-11-13",
  time_zone: "UTC",
};

function makeSnapshot({
  profileId = "work",
  generation = "initial",
  seq = 100,
  cursor = `${generation}/${seq}`,
  tasks,
}: {
  profileId?: string;
  generation?: string;
  seq?: number;
  cursor?: string;
  tasks: readonly Task[];
}) {
  const pid = profile(profileId);
  const bootstrap = {
    kind: "bootstrap",
    profile_id: pid,
    cursor,
    through: { generation, seq },
    view_clock: viewClock,
    tasks,
    dependencies: [],
    graph: tasks.map((task) => ({
      task_id: task.id,
      ready: true,
      blocked: false,
      open_blocker_count: 0,
      remaining_energy: { energy: 0, unweighted: 0 },
    })),
    catalog: {
      profile: { id: pid, name: "Work", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: {
        all: tasks.length,
        today: 0,
        overdue: 0,
        scheduled: 0,
        inbox: tasks.length,
      },
      views: {
        all: [
          {
            name: "P1",
            task_ids: tasks
              .filter((task) => task.priority === "P1")
              .map((task) => task.id),
          },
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
        inbox: [{ name: "Inbox", task_ids: tasks.map((task) => task.id) }],
      },
      dependency_order: tasks.map((task) => task.id),
      lightest_first: tasks.map((task) => task.id),
    },
  } as unknown as Bootstrap;
  return profileSnapshotFromBootstrap(bootstrap);
}

function makeResult(snapshot: ProfileSnapshot): CatalogSearchResult {
  const groups = snapshot.catalog.views.all;
  const tasks = groups.flatMap(({ task_ids }) =>
    task_ids.flatMap((id) => snapshot.tasks.get(id) ?? []),
  );
  return {
    kind: "catalog",
    cursor: snapshot.cursor,
    typedWords: [],
    groups,
    tasks,
    counts: snapshot.catalog.counts,
  };
}

const qAllPlanning: CatalogQuery = {
  view: { kind: "catalog", name: "all" },
  order: "planning",
  filter: { kind: "And", predicates: [] },
};
const qAllTopo: CatalogQuery = {
  view: { kind: "catalog", name: "all" },
  order: "topo",
  filter: { kind: "And", predicates: [] },
};
const qToday: CatalogQuery = {
  view: { kind: "catalog", name: "today" },
  filter: { kind: "And", predicates: [] },
};

const e1 = fixtureTask({
  id: taskId("e1"),
  profile_id: profile("work"),
  title: "First in planning",
  priority: "P1",
  version: 1 as Task["version"],
});
const a1 = fixtureTask({
  id: taskId("a1"),
  profile_id: profile("work"),
  title: "Second in planning",
  priority: "P1",
  version: 1 as Task["version"],
});

const s1 = makeSnapshot({ tasks: [e1, a1] });
const r1 = makeResult(s1);
const e1Edited = fixtureTask({
  ...e1,
  title: "First edited",
  version: 2 as Task["version"],
});
const patch = {
  kind: "patch",
  profile_id: profile("work"),
  cursor: "initial/101",
  predecessor: "initial/100",
  through: { generation: "initial", seq: 101 },
  view_clock: viewClock,
  tasks: { upserted: [e1Edited], removed: [] },
  dependencies: { added: [], removed: [] },
  graph: { upserted: [], removed: [] },
} as unknown as Patch;
const s2 = applyProfilePatch(s1, patch);
if (s2 === null) throw new Error("Expected patch to apply");
const r2 = makeResult(s2);

const retained1: RetainedRows = {
  rows: r1,
  rowsSnapshot: s1,
  rowsQuery: qAllPlanning,
};
const pub1: SearchPublication = {
  snapshot: s1,
  query: qAllPlanning,
  value: { kind: "rows", result: r1 },
  retained: retained1,
  observation: undefined,
};
const pub2: SearchPublication = {
  snapshot: s2,
  query: qAllPlanning,
  value: { kind: "rows", result: r2 },
  retained: { rows: r2, rowsSnapshot: s2, rowsQuery: qAllPlanning },
  observation: undefined,
};

it("starts pending with no retained cut before the first publication", () => {
  expect(searchViewState(undefined, s1, qAllPlanning)).toEqual({
    current: undefined,
    rows: undefined,
    rowsSnapshot: undefined,
    rowsQuery: undefined,
    pending: true,
    message: undefined,
  });
});

it("marks the settled publication as current with pending false", () => {
  const state = searchViewState(pub1, s1, qAllPlanning);
  expect(state.current).toBe(pub1);
  expect(state.pending).toBe(false);
  expect(state.rows).toBe(r1);
  expect(state.rowsSnapshot).toBe(s1);
  expect(state.rowsQuery).toBe(qAllPlanning);
  expect(state.message).toBeUndefined();
});

it("retains the previous cut across a same-Profile, same-generation Patch while keeping pending true and current undefined, then flips cleanly so memo skips untouched rows", () => {
  const duringPatch = searchViewState(pub1, s2, qAllPlanning);
  expect(duringPatch.pending).toBe(true);
  expect(duringPatch.current).toBeUndefined();
  expect(duringPatch.rows).toBe(r1);
  expect(duringPatch.rowsSnapshot).toBe(s1);
  expect(duringPatch.rowsQuery).toBe(qAllPlanning);

  const displayedBefore = displayedSearchResult(
    duringPatch.rows,
    duringPatch.rowsQuery,
  );
  expect(displayedBefore?.groups[0]?.task_ids).toEqual([a1.id, e1.id]);

  const settled = searchViewState(pub2, s2, qAllPlanning);
  expect(settled.pending).toBe(false);
  expect(settled.current).toBe(pub2);
  expect(settled.rows).toBe(r2);
  expect(settled.rowsSnapshot).toBe(s2);

  // Across S1 -> pending S2 -> settled S2, only the edited Task e1 redraws; untouched neighbour a1 keeps memoized props.
  const submitWrite: ListContext["submitWrite"] = () => true;
  const copyId: ListContext["copyId"] = () => undefined;
  const onMenuClick: ListContext["onMenuClick"] = () => undefined;
  const onMenuKeyDown: ListContext["onMenuKeyDown"] = () => undefined;
  const copyStatus = { current: null };
  const open = latestCallback(() => undefined);
  const propsFor = (result: CatalogSearchResult, snapshot: ProfileSnapshot) => {
    const context: ListContext = {
      signals: listSignals(snapshot),
      selected: undefined,
      pending: new Set(),
      canWrite: true,
      writeStateFor: () => idleWriteState,
      menuTaskId: undefined,
      copyTaskId: undefined,
      copyMessageFor: () => undefined,
      copyStatus,
      open: open.call,
      submitWrite,
      copyId,
      onMenuClick,
      onMenuKeyDown,
    };
    return result.tasks.map((task) => rowPropsFor(task, context));
  };
  const propsBefore = propsFor(r1, s1);
  const propsPending = propsFor(
    duringPatch.rows as CatalogSearchResult,
    duringPatch.rowsSnapshot as ProfileSnapshot,
  );
  const propsSettled = propsFor(
    settled.rows as CatalogSearchResult,
    settled.rowsSnapshot as ProfileSnapshot,
  );
  expect(
    propsBefore.every((prev, index) => {
      const next = propsPending[index];
      return next !== undefined && sameRowProps(prev, next);
    }),
  ).toBe(true);
  const redrawn = propsSettled
    .filter((next, index) => {
      const prev = propsPending[index];
      return prev !== undefined && !sameRowProps(prev, next);
    })
    .map(({ task }) => task.id);
  expect(redrawn).toEqual([e1.id]);
});

it("keeps rowsQuery paired with retained rows across a pending query change so order does not flip early", () => {
  const whileChangingOrder = searchViewState(pub1, s1, qAllTopo);
  expect(whileChangingOrder.pending).toBe(true);
  expect(whileChangingOrder.current).toBeUndefined();
  expect(whileChangingOrder.rows).toBe(r1);
  expect(whileChangingOrder.rowsSnapshot).toBe(s1);
  expect(whileChangingOrder.rowsQuery).toBe(qAllPlanning);
  const displayed = displayedSearchResult(
    whileChangingOrder.rows,
    whileChangingOrder.rowsQuery,
  );
  expect(displayed?.groups[0]?.task_ids).toEqual([a1.id, e1.id]);
});

it("clears retained rows on Profile switch, Generation change, and view switch", () => {
  const otherProfile = makeSnapshot({
    profileId: "home",
    generation: "initial",
    tasks: [],
  });
  expect(retainRows(retained1, otherProfile, qAllPlanning)).toBeUndefined();
  expect(searchViewState(pub1, otherProfile, qAllPlanning)).toEqual({
    current: undefined,
    rows: undefined,
    rowsSnapshot: undefined,
    rowsQuery: undefined,
    pending: true,
    message: undefined,
  });

  const restoredGeneration = makeSnapshot({
    profileId: "work",
    generation: "restore-1",
    tasks: [e1, a1],
  });
  expect(
    retainRows(retained1, restoredGeneration, qAllPlanning),
  ).toBeUndefined();
  expect(searchViewState(pub1, restoredGeneration, qAllPlanning)).toEqual({
    current: undefined,
    rows: undefined,
    rowsSnapshot: undefined,
    rowsQuery: undefined,
    pending: true,
    message: undefined,
  });

  expect(retainRows(retained1, s1, qToday)).toBeUndefined();
  expect(searchViewState(pub1, s1, qToday)).toEqual({
    current: undefined,
    rows: undefined,
    rowsSnapshot: undefined,
    rowsQuery: undefined,
    pending: true,
    message: undefined,
  });
});

it("retains the previous cut when a refused/failed message publishes on the same Profile, Generation, and view", () => {
  const refused: SearchPublication = {
    snapshot: s2,
    query: qAllPlanning,
    value: {
      kind: "message",
      outcome: "refused",
      message: "Search is too broad.",
    },
    retained: retainRows(retained1, s2, qAllPlanning),
    observation: undefined,
  };
  const state = searchViewState(refused, s2, qAllPlanning);
  expect(state.pending).toBe(false);
  expect(state.current).toBe(refused);
  expect(state.rows).toBe(r1);
  expect(state.rowsSnapshot).toBe(s1);
  expect(state.rowsQuery).toBe(qAllPlanning);
  expect(state.message).toEqual({
    kind: "message",
    outcome: "refused",
    message: "Search is too broad.",
  });
});
