import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type Bootstrap, Task } from "@todo/contract";
import { StrictMode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskSearch } from "../search/task-search.tsx";
import { type PlanningOrder, planningOrders } from "../shell/navigation.tsx";
import { Shell } from "../shell/shell.tsx";
import { fixtureTask } from "./task-fixture.ts";
import { TaskRow } from "./task-row.tsx";
import { idleWriteState } from "./task-write.ts";

const at = "2026-11-21T15:00:00Z";
const profileId = Task.fields.profile_id.make("work");

function makeSnapshot(): ProfileSnapshot {
  const task = fixtureTask({
    profile_id: profileId,
    priority: "P1",
  });
  return profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor: "initial/10",
    through: { generation: "initial", seq: 10 },
    view_clock: { now: at, day: "2026-11-21", time_zone: "UTC" },
    tasks: [task],
    dependencies: [],
    graph: [],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
      views: {
        all: [
          { name: "P1", task_ids: [task.id] },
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
        inbox: [{ name: "Inbox", task_ids: [task.id] }],
      },
      dependency_order: [task.id],
      lightest_first: [task.id],
    },
  } as unknown as Bootstrap);
}

function renderWideShell() {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevMatchMedia = globalThis.matchMedia;
  globalThis.document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Document;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
  } as unknown as typeof globalThis & Window;
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  try {
    return renderToStaticMarkup(
      <Shell
        setCompact={async () => {}}
        detail={<p>Task detail</p>}
        planning={() => ({
          eyebrow: "Saturday, November 21",
          list: <p>List</p>,
        })}
      />,
    );
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.matchMedia = prevMatchMedia;
  }
}

it("places the Wide sidebar toggle directly inside .shell-pane before .shell-header so the eyebrow stays at the top", () => {
  const html = renderWideShell();
  const mainStart = html.indexOf('<main class="shell-pane');
  const toggleStart = html.indexOf("shell-sidebar-toggle");
  const headerStart = html.indexOf('<header class="shell-header');
  const eyebrowStart = html.indexOf("Saturday, November 21");
  expect(mainStart).toBeGreaterThanOrEqual(0);
  expect(toggleStart).toBeGreaterThan(mainStart);
  expect(toggleStart).toBeLessThan(headerStart);
  expect(headerStart).toBeLessThan(eyebrowStart);
});

it("displays the active order label inside the Order trigger with accessible Task order label", () => {
  const snapshot = makeSnapshot();
  for (const [id, label] of planningOrders) {
    const html = renderToStaticMarkup(
      <StrictMode>
        <TaskSearch
          snapshot={snapshot}
          queryTasks={() => undefined}
          view="all"
          compact={false}
          order={{ value: id as PlanningOrder, select: () => {} }}
          renderResults={() => <div />}
        />
      </StrictMode>,
    );
    expect(html, `order=${id}`).toContain(">Task order<");
    const labelMatch = html.match(/<div[^>]*id="([^"]+)"[^>]*>Task order</);
    expect(labelMatch?.[1], `order=${id}`).toBeDefined();
    const triggerMatch = html.match(
      /<button[^>]*data-slot="select-trigger"[^>]*>([\s\S]*?)<\/button>/,
    );
    expect(triggerMatch?.[0], `order=${id}`).toContain(
      `aria-labelledby="${labelMatch?.[1]}"`,
    );
    expect(triggerMatch?.[1], `order=${id}`).toBeDefined();
    expect(triggerMatch?.[1], `order=${id}`).toContain(label);
    expect(triggerMatch?.[1], `order=${id}`).not.toContain(">Order<");
  }
});

function renderRow(status: Task["status"]) {
  const task = fixtureTask({
    status,
    title: "Ship the 2.3 hotfix",
    energy: 4,
    estimate_min: 60,
    due_at: null,
    scheduled_at: null,
  });
  return renderToStaticMarkup(
    <TaskRow
      task={task}
      signals={{
        closed: status === "done" || status === "cancelled",
        urgency: undefined,
        blocked: 0,
        unblocks: 0,
        project: "Launch",
        tags: [],
        date: undefined,
      }}
      selected={false}
      pending={false}
      canWrite
      writeState={idleWriteState}
      menuOpen={false}
      copyMessage={undefined}
      copyStatus={undefined}
      open={() => {}}
      submitWrite={() => true}
      copyId={() => {}}
      onMenuClick={() => {}}
      onMenuKeyDown={() => {}}
      canDrag={false}
      dragging={false}
      dropTarget={false}
      onDragStart={undefined}
      onDragOver={undefined}
      onDragLeave={undefined}
      onDrop={undefined}
      onDragEnd={undefined}
    />,
  );
}

it("renders visible lowercase done and cancelled status words before Project on closed rows without duplicate sr-only text", () => {
  const openHtml = renderRow("open");
  expect(openHtml).not.toContain('class="task-status"');
  expect(openHtml).not.toContain("Completed");
  expect(openHtml).not.toContain("Cancelled");

  const doneHtml = renderRow("done");
  expect(doneHtml).toContain('<span class="task-status">done</span>');
  expect(doneHtml).not.toContain("Completed");
  expect(doneHtml.indexOf("60m")).toBeLessThan(
    doneHtml.indexOf('class="task-status"'),
  );
  expect(doneHtml.indexOf('class="task-status"')).toBeLessThan(
    doneHtml.indexOf('class="task-project"'),
  );

  const cancelledHtml = renderRow("cancelled");
  expect(cancelledHtml).toContain('<span class="task-status">cancelled</span>');
  expect(cancelledHtml).not.toContain("Cancelled ship");
  expect(cancelledHtml).not.toContain(">Cancelled<");
  expect(cancelledHtml.indexOf("60m")).toBeLessThan(
    cancelledHtml.indexOf('class="task-status"'),
  );
  expect(cancelledHtml.indexOf('class="task-status"')).toBeLessThan(
    cancelledHtml.indexOf('class="task-project"'),
  );
});
