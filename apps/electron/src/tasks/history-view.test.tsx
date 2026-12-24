import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryMenu, HistoryView, historyPlacement } from "./history-view.tsx";
import { fixtureTask } from "./task-fixture.ts";
import type { History } from "./use-task-history.ts";

const task = fixtureTask({
  version: 2 as never,
  created_at: "2026-11-21T15:00:00Z" as never,
});
const entries = [
  {
    seq: 1,
    actor: "owner",
    actor_kind: "owner",
    outcome: "committed",
    reason: null,
    event: {
      kind: "TaskCreated",
      entity_version: 1,
      occurred_at: "2026-11-21T10:00:00Z",
      task: { id: task.id, title: task.title, priority: task.priority },
    },
  },
] as never;
const loaded: History = { task: task.id, kind: "loaded", entries };

const render = (compact: boolean, forTask: typeof task | null = task) =>
  renderToStaticMarkup(
    <HistoryView
      history={loaded}
      task={forTask ?? undefined}
      context={{ task: task.id, title: (id) => id }}
      compact={compact}
      intoEditor
      back={() => {}}
      result={{ current: null }}
      copyText={async () => {}}
    />,
  );

it("counts the changes, the rejections, the Version and the day the Task was created, in Wide", () => {
  const stats =
    render(false).split("history-stats")[1]?.split("</dl>")[0] ?? "";
  expect(
    [...stats.matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>([^<]+)<\/dd>/g)].map(
      ([, label, value]) => [label, value],
    ),
  ).toEqual([
    ["Changes", "1"],
    ["Rejected", "0"],
    ["Version", "2"],
    [
      "Created",
      new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
        new Date("2026-11-21T15:00:00Z"),
      ),
    ],
  ]);
});

it("draws no stats in Compact and no Created stat for a Task the snapshot does not hold", () => {
  expect(render(true)).not.toContain("history-stats");
  expect(render(false, null)).not.toContain("<dt>Created</dt>");
});

it("draws each entry's lines inside the view's own list", () => {
  const html = render(false);
  expect(html).toContain(
    '<ol class="history-records" aria-label="History entries">',
  );
  expect(html).toContain('<p class="history-actor">by owner</p>');
  expect(html).toContain("<dt>Title</dt><dd>Prepare launch notes</dd>");
});

it("gives every entry the titles of the context and the set of entries a later one reverted", () => {
  const edit = (seq: number, extra: object = {}) => ({
    seq,
    actor: "owner",
    actor_kind: "owner",
    outcome: "committed",
    reason: null,
    event: {
      kind: "DependencyAdded",
      entity_version: 1,
      occurred_at: "2026-11-21T10:00:00Z",
      dependent_id: "d1",
      blocker_id: "b1",
      ...extra,
    },
  });
  const html = renderToStaticMarkup(
    <HistoryView
      history={
        {
          task: task.id,
          kind: "loaded",
          entries: [
            edit(1),
            edit(2, {
              kind: "TaskReverted",
              original_seq: 1,
              tasks: [],
              series: [],
            }),
          ],
        } as never
      }
      task={task}
      context={{ task: task.id, title: (id) => `Title of ${id}` }}
      compact={false}
      intoEditor
      back={() => {}}
      result={{ current: null }}
      copyText={async () => {}}
    />,
  );
  expect(html).toContain("Added: Title of d1 depends on Title of b1");
  // Entry 1 was reverted by entry 2, so only entry 2 offers Revert.
  expect(html.match(/history-revert/g)).toHaveLength(1);
  expect(html.indexOf('data-seq="2"')).toBeLessThan(
    html.indexOf("history-revert"),
  );
});

it("draws Compact's header as c16 does: the Task's title as the way back, History on the right, then the menu that holds Copy", () => {
  const html = render(true);
  expect(html).toContain('<header class="history-view-bar">');
  expect(html).toMatch(
    /<button[^>]*aria-label="Back to Task"[^>]*>[\s\S]*?<span class="history-view-back-title">Prepare launch notes<\/span><\/button><p class="history-view-name">History<\/p>/,
  );
  expect(html).toMatch(/aria-label="Task actions"/);
  // The id is not drawn in the header stack: it is in the menu (closed here), and the title stays a heading for readers.
  expect(html).not.toContain("history-view-head");
  expect(html).not.toContain(`<code>${task.id}</code>`);
  expect(html).toContain('<h1 class="sr-only">Prepare launch notes</h1>');
});

it("keeps the full header, with the id and its Copy, in Wide", () => {
  const html = render(false);
  expect(html).toContain('<header class="history-view-head">');
  expect(html).toContain(`<code>${task.id}</code>`);
  expect(html).not.toContain("history-view-bar");
});

it("holds Copy Task id, with the id, in the Compact header's menu", () => {
  const html = renderToStaticMarkup(
    <HistoryMenu id="task-1" copyText={async () => {}} defaultOpen />,
  );
  expect(html).toContain("Copy Task id <code>task-1</code>");
});

it("renders mixed acted entries cleanly without exposing credential ids for known kinds", () => {
  const baseEvent = {
    kind: "DependencyAdded",
    entity_version: 1,
    occurred_at: "2026-11-21T10:00:00Z",
    dependent_id: "d1",
    blocker_id: "b1",
  };
  const mixed = [
    {
      seq: 1,
      actor: "3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10",
      actor_kind: "unknown",
      outcome: "committed",
      reason: null,
      event: baseEvent,
    },
    {
      seq: 2,
      actor: "0123456789abcdef0123456789abcdef",
      actor_kind: "token",
      actor_label: "ci",
      outcome: "committed",
      reason: null,
      event: baseEvent,
    },
    {
      seq: 3,
      actor: "99999999-aaaa-4bbb-8ccc-dddddddddddd",
      actor_kind: "session",
      outcome: "committed",
      reason: null,
      event: baseEvent,
    },
    {
      seq: 4,
      actor: "scheduler",
      actor_kind: "scheduler",
      outcome: "committed",
      reason: null,
      event: baseEvent,
    },
    {
      seq: 5,
      actor: "anonymous",
      actor_kind: "anonymous",
      outcome: "rejected",
      reason: "auth",
      event: baseEvent,
    },
  ] as never;
  const html = renderToStaticMarkup(
    <HistoryView
      history={{ task: task.id, kind: "loaded", entries: mixed }}
      task={task}
      context={{ task: task.id, title: (id) => id }}
      compact={false}
      intoEditor
      back={() => {}}
      result={{ current: null }}
      copyText={async () => {}}
    />,
  );
  expect(html).toContain('<p class="history-actor">by anonymous</p>');
  expect(html).toContain('<p class="history-actor">by scheduler</p>');
  expect(html).toContain('<p class="history-actor">by session</p>');
  expect(html).toContain('<p class="history-actor">by token ci</p>');
  expect(html).toContain(
    '<p class="history-actor" title="3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10">by 3f9b6c1e</p>',
  );
  expect(html).not.toContain("01234567");
  expect(html).not.toContain("99999999");
});

it("places the open view in the Shell in Wide and over the window in Compact, and nowhere when it is closed", () => {
  expect(historyPlacement(false, true)).toEqual({
    inShell: true,
    overWindow: false,
  });
  expect(historyPlacement(true, true)).toEqual({
    inShell: false,
    overWindow: true,
  });
  expect(historyPlacement(false, false)).toEqual({
    inShell: false,
    overWindow: false,
  });
  expect(historyPlacement(true, false)).toEqual({
    inShell: false,
    overWindow: false,
  });
});
