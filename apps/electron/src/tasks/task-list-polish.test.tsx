import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import type { Bootstrap, Task } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureTask } from "./task-fixture.ts";
import { TaskList } from "./task-list.tsx";

const at = "2026-11-13T15:00:00Z";
const profileId = "work" as Task["profile_id"];
const viewClock = { now: at, day: "2026-11-13", time_zone: "UTC" };

function buildCatalog(tasks: readonly Task[]) {
  const openTasks = tasks.filter(
    (task) => task.status !== "done" && task.status !== "cancelled",
  );
  const allIds = tasks.map((task) => task.id);
  return {
    profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
    projects: [],
    tags: [],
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
        { name: "P1", task_ids: allIds },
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
  };
}

it("renders scheduled calendar icon, data-status attribute on closed rows, and centered empty state copy", () => {
  const scheduledOnly = fixtureTask({
    id: "sched-1" as Task["id"],
    profile_id: profileId,
    title: "Scheduled only",
    due_at: null,
    scheduled_at: {
      kind: "date",
      date: "2026-11-14",
    } as unknown as Task["scheduled_at"],
  });
  const dueTask = fixtureTask({
    id: "due-1" as Task["id"],
    profile_id: profileId,
    title: "Due only",
    due_at: { kind: "date", date: "2026-11-14" } as unknown as Task["due_at"],
    scheduled_at: null,
  });
  const doneTask = fixtureTask({
    id: "done-1" as Task["id"],
    profile_id: profileId,
    title: "Done task",
    status: "done",
  });
  const snapshot = profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor: "initial/1",
    through: { generation: "initial", seq: 1 },
    view_clock: viewClock,
    tasks: [scheduledOnly, dueTask, doneTask],
    dependencies: [],
    graph: [],
    catalog: buildCatalog([scheduledOnly, dueTask, doneTask]),
  } as unknown as Bootstrap);

  const html = renderToStaticMarkup(
    <TaskList
      result={{
        kind: "catalog",
        cursor: snapshot.cursor,
        typedWords: [],
        groups: [
          {
            name: "P1",
            task_ids: [scheduledOnly.id, dueTask.id, doneTask.id],
          },
        ],
        tasks: [scheduledOnly, dueTask, doneTask],
        counts: snapshot.catalog.counts,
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
  expect(html).toContain('data-scheduled="true"');
  expect(html).toContain('data-task-id="done-1"');
  expect(html).toContain('data-status="done"');
  expect(html).toContain('<span class="task-status">done</span>');
  expect(html).toContain(">3 tasks</footer>");

  const emptyHtml = renderToStaticMarkup(
    <TaskList
      result={{
        kind: "catalog",
        cursor: snapshot.cursor,
        typedWords: [],
        groups: [],
        tasks: [],
        counts: snapshot.catalog.counts,
      }}
      snapshot={snapshot}
      selected={undefined}
      pending={new Set()}
      canWrite
      view="inbox"
      bridge={{ copyText: async () => undefined } as never}
      session={{} as never}
      open={() => undefined}
    />,
  );
  expect(emptyHtml).toContain("Your Inbox is clear");
  expect(emptyHtml).toContain("Quick add");
});
