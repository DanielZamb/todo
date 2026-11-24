import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { DependencyLists, RelationRow } from "./dependency-lists.ts";
import { HistoryPanel } from "./history-panel.tsx";
import {
  type DetailTab,
  TaskDetailTabs,
  tabForView,
  tabSwitch,
} from "./task-detail-tabs.tsx";
import { fixtureTask } from "./task-fixture.ts";
import type { History } from "./use-task-history.ts";

const link = {
  id: "attachment-1",
  kind: "link",
  url: "https://example.com/plan",
  label: "Launch plan",
  added_at: "2026-11-21T00:00:00Z",
};
const task = fixtureTask({ attachments: [link] as never });
const catalog = { projects: [], tags: [] } as never;

const neighbour = (id: string, title: string): RelationRow => ({
  id: id as never,
  task: fixtureTask({ id: id as never, title }),
  title,
  state: "open",
  project: undefined,
});
const relations: DependencyLists = {
  state: "ready",
  dependsOn: [],
  blocks: [neighbour("post", "Publish the launch post")],
};

function render(
  tab: DetailTab,
  {
    allowed = true,
    entries,
    forTask = task,
    lists = relations,
    openGraph,
  }: {
    allowed?: boolean;
    entries?: History;
    forTask?: typeof task;
    lists?: DependencyLists;
    openGraph?: () => void;
  } = {},
) {
  return renderToStaticMarkup(
    <TaskDetailTabs
      task={forTask}
      catalog={catalog}
      tab={tab}
      onTab={() => {}}
      relations={lists}
      history={{
        allowed,
        entries,
        context: { task: "task-1", title: (id) => id },
        result: { current: null },
        open: () => {},
        viewOpen: false,
      }}
      openNeighbour={() => {}}
      openGraph={openGraph}
      copyText={async () => {}}
    />,
  );
}

const tabs = (html: string) =>
  [...html.matchAll(/<button[^>]*role="tab"[^>]*>(.*?)<\/button>/g)].map(
    ([, name]) => (name ?? "").replace(/<[^>]+>/g, " ").trim(),
  );

it("draws Attachments, Dependencies with the number of relations, and History, in that order", () => {
  expect(tabs(render("attachments"))).toEqual([
    "Attachments 1",
    "Dependencies 1",
    "History",
  ]);
  expect(
    tabs(
      render("attachments", {
        forTask: fixtureTask(),
        lists: { state: "free", dependsOn: [], blocks: [] },
      }),
    ),
  ).toEqual(["Attachments", "Dependencies", "History"]);
});

it("names the strip and selects the tab it was given", () => {
  const html = render("history");
  expect(html).toContain('aria-label="More about this Task"');
  expect(html).toMatch(
    /<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*>History/,
  );
  expect(html).toMatch(
    /<button[^>]*role="tab"[^>]*aria-selected="false"[^>]*>Attachments/,
  );
});

it("puts the arrow on History and on Dependencies, not on Attachments", () => {
  expect(render("attachments")).not.toContain("task-detail-tab-open");
  const history = render("history");
  expect(history).toContain('aria-label="Open History view"');
  expect(history).not.toContain("Open Dependency graph");
  const dependencies = render("dependencies");
  expect(dependencies).toContain('aria-label="Open Dependency graph"');
  expect(dependencies).not.toContain("Open History view");
});

it("enables the Dependency graph arrow and View Dependencies when openGraph is supplied, and draws them disabled otherwise", () => {
  const graph =
    render("dependencies").match(
      /<button[^>]*aria-label="Open Dependency graph"[^>]*>/,
    )?.[0] ?? "";
  expect(graph).toContain('aria-disabled="true"');
  expect(graph).toContain('title="Not available yet"');
  const opened =
    render("dependencies", { openGraph: () => {} }).match(
      /<button[^>]*aria-label="Open Dependency graph"[^>]*>/,
    )?.[0] ?? "";
  expect(opened).toContain('title="Open Dependency graph"');
  expect(opened).not.toContain("aria-disabled");
  expect(opened).not.toContain("disabled");
  const view = (html: string) =>
    html.match(
      /<button[^>]*>(?:(?!<\/button>)[\s\S])*View Dependencies/,
    )?.[0] ?? "";
  expect(view(render("dependencies"))).toContain('aria-disabled="true"');
  expect(view(render("dependencies", { openGraph: () => {} }))).not.toContain(
    "aria-disabled",
  );
  const open = (allowed: boolean) =>
    render("history", { allowed }).match(
      /<button[^>]*aria-label="Open History view"[^>]*>/,
    )?.[0] ?? "";
  expect(open(true)).not.toContain("disabled");
  expect(open(false)).toContain("disabled");
});

it("keeps the Attachments panel mounted under another tab, and mounts the others only when chosen", () => {
  const history = render("history");
  expect(history).toContain("Launch plan");
  expect(history).not.toContain("dependency-summary");
  expect(history).toContain("history-panel");
  const dependencies = render("dependencies");
  expect(dependencies).toContain("Launch plan");
  expect(dependencies).toContain("dependency-summary");
  expect(dependencies).not.toContain("history-panel");
  const attachments = render("attachments");
  expect(attachments).not.toContain("dependency-summary");
  expect(attachments).not.toContain("history-panel");
});

it("draws the Attachments tab as the Details drew them, with hidden targets behind the reveal", () => {
  const html = render("attachments");
  expect(html).toContain("task-detail-attachments");
  expect(html).toContain("Launch plan");
  expect(html).not.toContain("https://example.com/plan");
});

it("draws the Dependencies tab from the lists it is given", () => {
  const html = render("dependencies");
  expect(html).toContain("Ready. Nothing it depends on is open.");
  expect(html).toContain("Blocks <span>1</span>");
  expect(html).toContain('aria-label="Open Publish the launch post"');
});

const loaded = (count: number): History =>
  ({
    task: task.id,
    kind: "loaded",
    entries: Array.from({ length: count }, (_, index) => ({
      seq: index + 1,
      actor: "0123456789abcdef0123456789abcdef",
      actor_kind: "token",
      actor_label: "sync-bot",
      outcome: "committed",
      reason: null,
      event: {
        kind: "TaskCreated",
        occurred_at: "2026-11-21T00:00:00Z",
        task: { id: task.id, title: task.title, priority: task.priority },
      },
    })),
  }) as never;

const panel = (history: History | undefined, allowed = true) =>
  renderToStaticMarkup(
    <HistoryPanel
      history={history}
      allowed={allowed}
      context={{ task: "task-1", title: (id) => id }}
      result={{ current: null }}
    />,
  );

it("says what the History tab is doing: loading, failed, empty, offline", () => {
  expect(panel(undefined)).toContain("Loading History…");
  expect(panel({ task: task.id, kind: "loading" })).toContain(
    "Loading History…",
  );
  expect(panel({ task: task.id, kind: "failed" })).toContain(
    '<p role="alert">Could not load History.</p>',
  );
  expect(panel(loaded(0))).toContain("No History entries.");
  expect(panel(loaded(2), false)).toContain(
    "History is not available while offline.",
  );
  expect(panel(loaded(2), false)).not.toContain("history-records");
});

it("draws the entries newest first under a screen-reader heading", () => {
  const html = panel(loaded(3));
  expect(html).toContain('<h3 class="sr-only">Task History</h3>');
  expect(html).toContain('<p class="history-actor">by token sync-bot</p>');
  expect(html).not.toContain("01234567");
  expect(html.match(/data-seq="(\d+)"/g)).toEqual([
    'data-seq="3"',
    'data-seq="2"',
    'data-seq="1"',
  ]);
});

it("asks the History hook to read when History is chosen and to release when it is left", () => {
  expect(tabSwitch("attachments", "history")).toEqual({
    changed: true,
    release: false,
    watch: true,
  });
  expect(tabSwitch("history", "dependencies")).toEqual({
    changed: true,
    release: true,
    watch: false,
  });
  expect(tabSwitch("history", "attachments").release).toBe(true);
  expect(tabSwitch("dependencies", "attachments")).toEqual({
    changed: true,
    release: false,
    watch: false,
  });
  expect(tabSwitch("history", "history")).toEqual({
    changed: false,
    release: false,
    watch: false,
  });
});

it("puts the History tab on show when the full view opens beside the details, in Wide only", () => {
  expect(tabForView(true, false, "attachments")).toBe("history");
  expect(tabForView(true, false, "dependencies")).toBe("history");
  expect(tabForView(true, false, "history")).toBeUndefined();
  expect(tabForView(false, false, "attachments")).toBeUndefined();
  expect(tabForView(true, true, "attachments")).toBeUndefined();
});
