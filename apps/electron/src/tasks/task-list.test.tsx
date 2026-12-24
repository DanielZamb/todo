import { expect, it } from "@effect/vitest";
import {
  applyProfilePatch,
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import type { Bootstrap, Patch, Task } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import { transitionTask } from "./commands.ts";
import { listSignals } from "./list-signals.ts";
import {
  type ListContext,
  latestCallback,
  type RowProps,
  rowPropsFor,
  sameRowProps,
} from "./row-props.ts";
import { fixtureTask } from "./task-fixture.ts";
import { TaskList } from "./task-list.tsx";
import { TaskRow } from "./task-row.tsx";
import { idleWriteState, type WriteState } from "./task-write.ts";

const at = "2026-11-13T15:00:00Z";
const profileId = "work" as Task["profile_id"];
const priorities = ["P1", "P2", "P3", "P4"] as const;
const viewClock = {
  now: at,
  day: "2026-11-13",
  time_zone: "UTC",
};

function makeTask(index: number) {
  const id = `bench-${String(index + 1).padStart(4, "0")}` as Task["id"];
  const status =
    index % 10 === 9 ? "done" : index % 10 === 8 ? "cancelled" : "open";
  return fixtureTask({
    id,
    profile_id: profileId,
    title: `Bench ${String(index + 1).padStart(4, "0")}`,
    description: `Description of Bench ${index + 1}`,
    project_id: `project-${index % 12}` as Task["project_id"],
    priority: priorities[index % 4] ?? "P2",
    scheduled_at: null,
    due_at:
      index % 3 === 0
        ? ({ kind: "date", date: "2026-11-20" } as unknown as Task["due_at"])
        : null,
    energy: null,
    estimate_min: null,
    source: "fixture" as Task["source"],
    tags: [
      `tag-${index % 27}` as Task["tags"][number],
      `tag-${(index + 7) % 27}` as Task["tags"][number],
    ],
    version: 1 as Task["version"],
    status,
    created_at: at as Task["created_at"],
    updated_at: at as Task["updated_at"],
  });
}

function buildCatalog(tasks: readonly Task[]) {
  const openTasks = tasks.filter(
    (task) => task.status !== "done" && task.status !== "cancelled",
  );
  const byPriority = (priority: (typeof priorities)[number]) =>
    tasks.filter((task) => task.priority === priority).map((task) => task.id);
  const projects = Array.from({ length: 12 }, (_, index) => ({
    id: `project-${index}`,
    name: `Project ${index}`,
    profile_id: profileId,
    created_at: at,
    updated_at: at,
    open_task_count: openTasks.filter(
      (task) => task.project_id === `project-${index}`,
    ).length,
  }));
  const tags = Array.from({ length: 27 }, (_, index) => ({
    id: `tag-${index}`,
    name: `tag${index}`,
    profile_id: profileId,
    open_task_count: openTasks.filter((task) =>
      task.tags.includes(`tag-${index}` as Task["tags"][number]),
    ).length,
  }));
  const allIds = tasks.map((task) => task.id);
  return {
    profile: {
      id: profileId,
      name: "Work",
      created_at: at,
      updated_at: at,
    },
    projects,
    tags,
    counts: {
      all: openTasks.length,
      today: 0,
      overdue: 0,
      scheduled: openTasks.filter((task) => task.due_at !== null).length,
      inbox: openTasks.filter(
        (task) => task.due_at === null && task.scheduled_at === null,
      ).length,
    },
    views: {
      all: [
        { name: "P1", task_ids: byPriority("P1") },
        { name: "P2", task_ids: byPriority("P2") },
        { name: "P3", task_ids: byPriority("P3") },
        { name: "P4", task_ids: byPriority("P4") },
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
    dependency_order: allIds,
    lightest_first: allIds,
  };
}

function buildLargeFixture() {
  const tasks = Array.from({ length: 480 }, (_, index) => makeTask(index));
  const bootstrap = {
    kind: "bootstrap",
    profile_id: profileId,
    cursor: "initial/100",
    through: { generation: "initial", seq: 100 },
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
    catalog: buildCatalog(tasks),
  } as unknown as Bootstrap;
  return { tasks, snapshot: profileSnapshotFromBootstrap(bootstrap) };
}

function makePatch(
  seq: number,
  changes: {
    upsertedTasks?: readonly Task[];
    removedTasks?: readonly Task["id"][];
    addedDependencies?: readonly {
      profile_id: Task["profile_id"];
      dependent_id: Task["id"];
      blocker_id: Task["id"];
    }[];
    upsertedGraph?: readonly {
      task_id: Task["id"];
      ready: boolean;
      blocked: boolean;
      open_blocker_count: number;
      remaining_energy: { energy: number; unweighted: number };
    }[];
    catalog?: ReturnType<typeof buildCatalog>;
  },
) {
  return {
    kind: "patch",
    profile_id: profileId,
    cursor: `initial/${seq}`,
    predecessor: "initial/100",
    through: { generation: "initial", seq },
    view_clock: viewClock,
    tasks: {
      upserted: changes.upsertedTasks ?? [],
      removed: changes.removedTasks ?? [],
    },
    dependencies: {
      added: changes.addedDependencies ?? [],
      removed: [],
    },
    graph: {
      upserted: changes.upsertedGraph ?? [],
      removed: [],
    },
    ...(changes.catalog === undefined ? {} : { catalog: changes.catalog }),
  } as unknown as Patch;
}

function catalogResult(snapshot: ProfileSnapshot): CatalogSearchResult {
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

type MemoComponent = {
  readonly $$typeof?: symbol;
  readonly compare?: (previous: RowProps, next: RowProps) => boolean;
};

const memoRow = TaskRow as unknown as MemoComponent;
const memoList = TaskList as unknown as { readonly $$typeof?: symbol };
const submitWrite: RowProps["submitWrite"] = () => true;
const copyId: RowProps["copyId"] = () => undefined;
const onMenuClick: RowProps["onMenuClick"] = () => undefined;
const onMenuKeyDown: RowProps["onMenuKeyDown"] = () => undefined;
const copyStatus = { current: null };

function rowPropsMap(
  snapshot: ProfileSnapshot,
  open: ListContext["open"],
  overrides: Partial<
    Pick<
      ListContext,
      "menuTaskId" | "copyTaskId" | "copyMessageFor" | "writeStateFor"
    >
  > = {},
): Map<Task["id"], RowProps> {
  const signals = listSignals(snapshot);
  const context: ListContext = {
    signals,
    selected: undefined,
    pending: new Set(),
    canWrite: true,
    writeStateFor: overrides.writeStateFor ?? (() => idleWriteState),
    menuTaskId: overrides.menuTaskId,
    copyTaskId: overrides.copyTaskId,
    copyMessageFor: overrides.copyMessageFor ?? (() => undefined),
    copyStatus,
    open,
    submitWrite,
    copyId,
    onMenuClick,
    onMenuKeyDown,
  };
  return new Map(
    catalogResult(snapshot).tasks.map((task) => [
      task.id,
      rowPropsFor(task, context),
    ]),
  );
}

function changedRowsAfterPatch(before: ProfileSnapshot, patch: Patch) {
  const after = applyProfilePatch(before, patch);
  if (after === null) throw new Error("Expected patch to apply");
  const open = latestCallback<[Task, HTMLElement, Event], undefined>(
    () => undefined,
  );
  const previous = rowPropsMap(before, open.call);
  // Simulate the parent workspace rebuilding `open` on the next render; the list passes `open.call`.
  open.update(() => undefined);
  const next = rowPropsMap(after, open.call);
  const compare = memoRow.compare;
  if (!compare) throw new Error("Expected TaskRow to be memoized with compare");
  const changed: Task["id"][] = [];
  const kept = new Map<Task["id"], RowProps>();
  for (const [id, nextProps] of next) {
    const previousProps = previous.get(id);
    if (!previousProps || !compare(previousProps, nextProps)) {
      changed.push(id);
      kept.set(id, nextProps);
    } else {
      kept.set(id, previousProps);
    }
  }
  return { after, previous, next, changed, kept };
}

function writtenVersion(task: Task) {
  let sent: { payload: { from_version: number } } | undefined;
  transitionTask(task, "complete")(
    {
      tasks: {
        transition: (request: never) => {
          sent = request;
          return undefined;
        },
      },
    } as never,
    profileId,
  );
  return sent?.payload.from_version;
}

it("memoizes TaskRow with sameRowProps as the row comparator", () => {
  expect(memoRow.$$typeof).toBe(Symbol.for("react.memo"));
  expect(memoRow.compare).toBe(sameRowProps);
});

it("draws only the start of a long list, says where each row is, and always draws the selected row and the one focus goes back to", () => {
  const { snapshot } = buildLargeFixture();
  const result = catalogResult(snapshot);
  const p4 = result.groups[3]?.task_ids ?? [];
  const [selected, opener] = [p4[60], p4[100]];
  if (!selected || !opener) throw new Error("Missing P4 rows");
  const html = renderToStaticMarkup(
    <TaskList
      result={result}
      snapshot={snapshot}
      selected={selected as Task["id"]}
      returnTo={{ current: { id: opener as Task["id"] } }}
      pending={new Set()}
      canWrite
      bridge={{ copyText: async () => undefined } as never}
      session={{} as never}
      open={() => undefined}
    />,
  );
  const rows = html.match(/class="task-row"/gu) ?? [];
  expect(rows.length).toBeGreaterThan(10);
  expect(rows.length).toBeLessThan(40);
  expect(html).toContain(
    `data-task-id="${selected}" aria-posinset="61" aria-setsize="120"`,
  );
  expect(html).toContain(
    `data-task-id="${opener}" aria-posinset="101" aria-setsize="120"`,
  );
  for (const { name } of result.groups)
    expect(html).toContain(`aria-label="${name}"`);
  expect(html).toContain("480 tasks");
});

it("draws a short list whole, without gaps or positions", () => {
  const { snapshot } = buildLargeFixture();
  const all = catalogResult(snapshot);
  const tasks = all.tasks.slice(0, 100);
  const html = renderToStaticMarkup(
    <TaskList
      result={{
        ...all,
        tasks,
        groups: [{ name: "P1", task_ids: tasks.map(({ id }) => id) }],
      }}
      snapshot={snapshot}
      selected={undefined}
      pending={new Set()}
      canWrite
      bridge={{ copyText: async () => undefined } as never}
      session={{} as never}
      open={() => undefined}
    />,
  );
  expect(html.match(/class="task-row"/gu)).toHaveLength(100);
  expect(html).not.toContain("task-row-gap");
  expect(html).not.toContain("aria-setsize");
});

it("renders the TaskList groups and reflects a committed Title edit Patch", () => {
  const { tasks, snapshot: before } = buildLargeFixture();
  const target = tasks[4];
  if (!target) throw new Error("Missing bench-0005");
  const edited = fixtureTask({
    ...target,
    title: "Bench 0005 edited",
    version: 2 as Task["version"],
  });
  const after = applyProfilePatch(
    before,
    makePatch(101, { upsertedTasks: [edited] }),
  );
  if (after === null) throw new Error("Expected patch to apply");

  const render = (snapshot: ProfileSnapshot) =>
    renderToStaticMarkup(
      <TaskList
        result={catalogResult(snapshot)}
        snapshot={snapshot}
        selected={undefined}
        pending={new Set()}
        canWrite
        bridge={{ copyText: async () => undefined } as never}
        session={{} as never}
        open={() => undefined}
      />,
    );

  const beforeHtml = render(before);
  const afterHtml = render(after);
  expect(beforeHtml).toContain("Bench 0005");
  expect(beforeHtml).not.toContain("Bench 0005 edited");
  expect(afterHtml).toContain("Bench 0005 edited");
  expect(afterHtml).toContain("480 tasks");
  expect(afterHtml).not.toContain("480 tasks total");
});

it("redraws only the single edited row on a Title edit Patch across 480 Tasks", () => {
  const { tasks, snapshot } = buildLargeFixture();
  const target = tasks[1];
  if (!target) throw new Error("Missing bench-0002");
  const edited = fixtureTask({
    ...target,
    title: "Bench 0002 edited",
    version: 2 as Task["version"],
  });
  const { next, changed } = changedRowsAfterPatch(
    snapshot,
    makePatch(101, { upsertedTasks: [edited] }),
  );
  expect(next.size).toBe(480);
  expect(changed).toEqual([target.id]);
});

it("redraws only the edited row on a Version-only Patch and sends the updated Version while neighbours keep theirs", () => {
  const { tasks, snapshot } = buildLargeFixture();
  const neighbour = tasks[0];
  const target = tasks[1];
  if (!neighbour || !target) throw new Error("Missing bench tasks");
  const bumped = fixtureTask({
    ...target,
    version: 2 as Task["version"],
  });
  const { changed, kept } = changedRowsAfterPatch(
    snapshot,
    makePatch(101, { upsertedTasks: [bumped] }),
  );
  expect(changed).toEqual([target.id]);
  const editedRow = kept.get(target.id);
  const neighbourRow = kept.get(neighbour.id);
  if (!editedRow || !neighbourRow) throw new Error("Missing kept rows");
  expect(writtenVersion(editedRow.task)).toBe(2);
  expect(writtenVersion(neighbourRow.task)).toBe(1);
});

it("redraws only the edited row on a Priority edit Patch across 480 Tasks", () => {
  const { tasks, snapshot } = buildLargeFixture();
  const target = tasks[1];
  if (!target) throw new Error("Missing bench-0002");
  const reprioritized = fixtureTask({
    ...target,
    priority: "P1",
    version: 2 as Task["version"],
  });
  const afterTasks = tasks.map((task) =>
    task.id === target.id ? reprioritized : task,
  );
  const { changed } = changedRowsAfterPatch(
    snapshot,
    makePatch(101, {
      upsertedTasks: [reprioritized],
      catalog: buildCatalog(afterTasks),
    }),
  );
  expect(changed).toEqual([target.id]);
});

it("redraws exactly the two joined Tasks when a Dependency is added", () => {
  const { tasks, snapshot } = buildLargeFixture();
  const blocker = tasks[0];
  const dependent = tasks[1];
  if (!blocker || !dependent) throw new Error("Missing bench tasks");
  const { changed } = changedRowsAfterPatch(
    snapshot,
    makePatch(101, {
      addedDependencies: [
        {
          profile_id: profileId,
          dependent_id: dependent.id,
          blocker_id: blocker.id,
        },
      ],
      upsertedGraph: [
        {
          task_id: dependent.id,
          ready: false,
          blocked: true,
          open_blocker_count: 1,
          remaining_energy: { energy: 0, unweighted: 0 },
        },
      ],
    }),
  );
  expect(changed).toEqual([blocker.id, dependent.id]);
});

it("redraws 0 rows and does not throw when a Patch removes an absent Task id", () => {
  const { snapshot } = buildLargeFixture();
  const { after, changed } = changedRowsAfterPatch(
    snapshot,
    makePatch(101, { removedTasks: ["missing-task" as Task["id"]] }),
  );
  expect(after.tasks.size).toBe(480);
  expect(changed).toEqual([]);
});

it("keeps all existing rows unchanged and adds the new row when a Patch upserts a 481st Task", () => {
  const { tasks, snapshot } = buildLargeFixture();
  const created = makeTask(480);
  const afterTasks = [...tasks, created];
  const { after, next, changed } = changedRowsAfterPatch(
    snapshot,
    makePatch(101, {
      upsertedTasks: [created],
      upsertedGraph: [
        {
          task_id: created.id,
          ready: true,
          blocked: false,
          open_blocker_count: 0,
          remaining_energy: { energy: 0, unweighted: 0 },
        },
      ],
      catalog: buildCatalog(afterTasks),
    }),
  );
  expect(after.tasks.size).toBe(481);
  expect(next.size).toBe(481);
  expect(changed).toEqual([created.id]);
});

it("memoizes TaskList so unrelated parent renders skip row reconciliation", () => {
  expect(memoList.$$typeof).toBe(Symbol.for("react.memo"));
});

it("redraws only the 1 affected row across 480 Tasks when its menu opens, its id copies, or its writeState transitions", () => {
  const { tasks, snapshot } = buildLargeFixture();
  const target = tasks[10];
  if (!target) throw new Error("Missing bench-0011");
  const open = latestCallback<[Task, HTMLElement, Event], undefined>(
    () => undefined,
  );
  const compare = memoRow.compare;
  if (!compare) throw new Error("Expected TaskRow compare");

  const base = rowPropsMap(snapshot, open.call);
  const withMenu = rowPropsMap(snapshot, open.call, { menuTaskId: target.id });
  const withCopy = rowPropsMap(snapshot, open.call, {
    copyTaskId: target.id,
    copyMessageFor: (id) => (id === target.id ? "Task id copied" : undefined),
  });
  const writeMap = new Map<Task["id"], WriteState>([
    [target.id, { kind: "pending" }],
  ]);
  const withWrite = rowPropsMap(snapshot, open.call, {
    writeStateFor: (id) => writeMap.get(id) ?? idleWriteState,
  });

  for (const variant of [withMenu, withCopy, withWrite]) {
    const changed = [...variant]
      .filter(([id, props]) => {
        const prev = base.get(id);
        return !prev || !compare(prev, props);
      })
      .map(([id]) => id);
    expect(changed).toEqual([target.id]);
  }
});

it("renders native row buttons with control slots and menu-trigger attributes", () => {
  const { snapshot } = buildLargeFixture();
  const html = renderToStaticMarkup(
    <TaskList
      result={catalogResult(snapshot)}
      snapshot={snapshot}
      selected={undefined}
      pending={new Set()}
      canWrite
      bridge={{ copyText: async () => undefined } as never}
      session={{} as never}
      open={() => undefined}
    />,
  );
  expect(html).toContain('data-slot="button" class="task-check"');
  expect(html).toContain('data-slot="button" class="task-open"');
  expect(html).toContain('data-slot="menu-trigger" class="task-row-icon"');
});
