import type { TaskQuery } from "@todo/client-core";
import {
  applyProfilePatch,
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import type { Cursor, Through } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, test } from "vitest";
import {
  buildBootstrap,
  buildPatch,
} from "../../../packages/sync/src/patch/build.ts";
import { deriveProfile } from "../../../packages/sync/src/projection/derive.ts";
import { displayedSearchResult } from "../src/search/task-search.tsx";
import type { CatalogSearchResult } from "../src/search/use-search-results.ts";
import type { Task } from "../src/tasks/commands.ts";
import { listSignals } from "../src/tasks/list-signals.ts";
import {
  type ListContext,
  latestCallback,
  type RowProps,
  rowPropsFor,
  sameRowProps,
} from "../src/tasks/row-props.ts";
import { TaskList } from "../src/tasks/task-list.tsx";
import { TaskRow } from "../src/tasks/task-row.tsx";
import { idleWriteState } from "../src/tasks/task-write.ts";

const at = "2026-11-13T15:00:00Z";
const priorities = ["P1", "P2", "P3", "P4"] as const;

function buildFixture(shape: {
  taskCount: number;
  projects: number;
  tags: number;
  due: number;
}) {
  const profile = {
    id: "work",
    name: "Work",
    created_at: at,
    updated_at: at,
  } as never;
  const projects = Array.from({ length: shape.projects }, (_, index) => ({
    id: `project-${index}`,
    name: `Project ${index}`,
    profile_id: "work",
    created_at: at,
    updated_at: at,
  })) as never;
  const tags = Array.from({ length: shape.tags }, (_, index) => ({
    id: `tag-${index}`,
    name: `tag${index}`,
    profile_id: "work",
  })) as never;
  const dueEvery = Math.floor(shape.taskCount / shape.due);
  const tasks = Array.from({ length: shape.taskCount }, (_, index) => {
    const status =
      index % 10 === 9 ? "done" : index % 10 === 8 ? "cancelled" : "open";
    return {
      id: `bench-${String(index + 1).padStart(4, "0")}`,
      profile_id: "work",
      title: `Bench ${String(index + 1).padStart(4, "0")}`,
      description: `Description of Bench ${index + 1}`,
      project_id: `project-${index % shape.projects}`,
      priority: priorities[index % 4] ?? "P2",
      scheduled_at: null,
      due_at:
        index % dueEvery === 0 ? { kind: "date", date: "2026-11-20" } : null,
      energy: null,
      estimate_min: null,
      source: "fixture",
      tags: [`tag-${index % shape.tags}`, `tag-${(index + 7) % shape.tags}`],
      version: 1,
      status,
      occurrence: null,
      created_at: at,
      updated_at: at,
      completed_at: null,
      deleted_at: null,
    };
  }) as unknown as readonly ReturnType<typeof deriveProfile>["tasks"][number][];
  const cut = {
    profile,
    projects,
    tags,
    tasks,
    dependencies: [],
    series: [],
    view_clock: { now: at, day: "2026-11-13", time_zone: "UTC" } as never,
  };
  const pos = (seq: number) => ({
    cursor: `initial/${seq}` as Cursor,
    through: { generation: "initial", seq } as Through,
  });
  const beforeProj = deriveProfile(cut);
  const edited = tasks.map((entry) =>
    entry.id === "bench-0002"
      ? {
          ...entry,
          title: "Bench 0002 edited",
          version: 2 as typeof entry.version,
          updated_at: "2026-11-13T15:00:01Z" as typeof entry.updated_at,
        }
      : entry,
  );
  const afterProj = deriveProfile({ ...cut, tasks: edited });
  const before = profileSnapshotFromBootstrap(
    buildBootstrap(beforeProj, pos(100)),
  );
  const patch = buildPatch({
    before: { ...beforeProj, ...pos(100) },
    after: { ...afterProj, ...pos(101) },
  });
  const after = applyProfilePatch(before, patch);
  if (after === null) throw new Error("Expected patch to apply");
  return { before, after };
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

const shapes = [
  ["ordinary (40)", { taskCount: 40, projects: 4, tags: 11, due: 14 }],
  ["large (480)", { taskCount: 480, projects: 12, tags: 27, due: 160 }],
] as const;

for (const [label, shape] of shapes) {
  const { before, after } = buildFixture(shape);
  const beforeResult = catalogResult(before);
  const afterResult = catalogResult(after);
  const open = latestCallback<[Task, HTMLElement, Event], undefined>(
    () => undefined,
  );
  const submitWrite: RowProps["submitWrite"] = () => true;
  const copyId: RowProps["copyId"] = () => undefined;
  const onMenuClick: RowProps["onMenuClick"] = () => undefined;
  const onMenuKeyDown: RowProps["onMenuKeyDown"] = () => undefined;
  const copyStatus = { current: null };
  const bridge = { copyText: async () => undefined } as never;
  const session = {} as never;
  const makeContext = (snapshot: ProfileSnapshot): ListContext => ({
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
  });
  const beforeProps = beforeResult.tasks.map((task) =>
    rowPropsFor(task, makeContext(before)),
  );
  const p1Group = afterResult.groups.find((group) => group.name === "P1");
  const p1Ids = new Set(p1Group?.task_ids ?? []);
  const p1Result: CatalogSearchResult = {
    ...afterResult,
    groups: p1Group ? [p1Group] : [],
    tasks: afterResult.tasks.filter((task) => p1Ids.has(task.id)),
  };
  const warmSignals = listSignals(after);
  for (const task of after.tasks.values()) warmSignals(task);
  const warmContext = makeContext(after);
  const fullContext: ListContext = { ...warmContext, signals: warmSignals };
  const unfilteredQuery: TaskQuery = {
    view: { kind: "catalog", name: "all" },
    order: "planning",
    filter: { kind: "And", predicates: [] },
  };
  const p1ById = new Map(
    p1Result.tasks.map((task) => [task.id, rowPropsFor(task, fullContext)]),
  );

  describe(`list-render ${label}`, () => {
    test("listSignals over every Task", async ({ bench }) => {
      await bench("listSignals over every Task", () => {
        const signals = listSignals(after);
        for (const task of after.tasks.values()) signals(task);
      }).run();
    });

    test("applyFilters warm listSignals + sameRowProps (P1 slice)", async ({
      bench,
    }) => {
      await bench(
        "applyFilters warm listSignals + sameRowProps (P1 slice)",
        () => {
          for (const task of p1Result.tasks) {
            const prev = p1ById.get(task.id);
            if (!prev) continue;
            sameRowProps(prev, rowPropsFor(task, fullContext));
          }
        },
      ).run();
    });

    test("clearFilters displayCatalogGroups (warm + cold)", async ({
      bench,
    }) => {
      displayedSearchResult(afterResult, {
        view: { kind: "catalog", name: "all" },
        order: "planning",
        filter: { kind: "And", predicates: [] },
      });
      await bench("clearFilters displayCatalogGroups (warm + cold)", () => {
        displayedSearchResult(afterResult, unfilteredQuery);
        displayedSearchResult(
          { ...afterResult, groups: afterResult.groups.map((g) => ({ ...g })) },
          unfilteredQuery,
        );
      }).run();
    });

    test("diff row props + render changed TaskRow only", async ({ bench }) => {
      await bench("diff row props + render changed TaskRow only", () => {
        const context = makeContext(after);
        const changed = [];
        for (let index = 0; index < afterResult.tasks.length; index++) {
          const task = afterResult.tasks[index];
          const prev = beforeProps[index];
          if (!task || !prev) continue;
          const next = rowPropsFor(task, context);
          if (!sameRowProps(prev, next)) {
            changed.push(<TaskRow key={task.id} {...next} />);
          }
        }
        if (changed.length !== 1)
          throw new Error(`Expected 1 changed row, saw ${changed.length}`);
        renderToStaticMarkup(changed);
      }).run();
    });

    test("full TaskList SSR (cold mount)", async ({ bench }) => {
      await bench("full TaskList SSR (cold mount)", () => {
        renderToStaticMarkup(
          <TaskList
            result={afterResult}
            snapshot={after}
            selected={undefined}
            pending={new Set()}
            canWrite
            bridge={bridge}
            session={session}
            open={() => undefined}
          />,
        );
      }).run();
    });

    test("filtered P1 TaskList SSR (applyFilters slice)", async ({ bench }) => {
      await bench("filtered P1 TaskList SSR (applyFilters slice)", () => {
        renderToStaticMarkup(
          <TaskList
            result={p1Result}
            snapshot={after}
            selected={undefined}
            pending={new Set()}
            canWrite
            bridge={bridge}
            session={session}
            open={() => undefined}
          />,
        );
      }).run();
    });
  });
}
