import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { DependencyLists, RelationRow } from "./dependency-lists.ts";
import { DependencySummary } from "./dependency-summary.tsx";
import { fixtureTask } from "./task-fixture.ts";

const row = (
  id: string,
  title: string,
  state: RelationRow["state"],
  project?: string,
): RelationRow => {
  const task = fixtureTask({
    id: id as never,
    title,
    status: state === "done" || state === "cancelled" ? state : "open",
  });
  return { id: task.id, task, title, state, project };
};

const editing = {
  session: {},
  snapshot: {},
  task: fixtureTask(),
  canWrite: true,
  busy: false,
} as never;

const render = (
  lists: DependencyLists,
  openGraph?: () => void,
  write?: typeof editing,
) =>
  renderToStaticMarkup(
    <DependencySummary
      lists={lists}
      open={() => undefined}
      copyText={async () => undefined}
      openGraph={openGraph}
      editing={write}
    />,
  );

const blockedPost = row("post", "Publish the launch post", "blocked", "Launch");
const checklist = row(
  "checklist",
  "Write the release checklist",
  "blocked",
  "Launch",
);

it("draws the state line, both lists with their counts, and the two actions for a ready Task", () => {
  const html = render({
    state: "ready",
    dependsOn: [],
    blocks: [blockedPost, checklist],
  });
  expect(html).toContain(
    '<p class="dependency-state" data-state="ready">Ready. Nothing it depends on is open.</p>',
  );
  expect(html).toContain("Depends on <span>0</span>");
  expect(html).toContain(
    '<p class="quiet">Nothing. It can start any time.</p>',
  );
  expect(html).toContain("Blocks <span>2</span>");
  expect(html.match(/<li class="dependency-row"/g)).toHaveLength(2);
});

it("draws a neighbour row: its title, Status and Project, its state, and the Open name", () => {
  const html = render({
    state: "blocked",
    dependsOn: [row("notes", "Prepare launch notes", "open")],
    blocks: [blockedPost],
  });
  expect(html).toContain(
    '<li class="dependency-row" data-state="open" data-task-id="notes">',
  );
  expect(html).toContain('aria-label="Open Prepare launch notes"');
  expect(html).toContain(
    '<span class="dependency-title">Prepare launch notes</span><span class="dependency-meta">open</span>',
  );
  expect(html).toContain(
    '<li class="dependency-row" data-state="blocked" data-task-id="post">',
  );
  expect(html).toContain('<span class="dependency-meta">open · Launch</span>');
  expect(html).toContain("Blocked. Finish what it depends on first.");
});

it("gives each row its id with Copy and the Task actions menu, as the main list row does", () => {
  const html = render({
    state: "ready",
    dependsOn: [],
    blocks: [blockedPost],
  });
  expect(html).toContain("<code>post</code>");
  expect(html).toContain('aria-label="Copy Task id post"');
  expect(html).toContain(
    'aria-label="Task actions for Publish the launch post"',
  );
  expect(html).toContain('class="task-row-actions"');
  expect(html).toContain('<span class="task-row-copy-status" role="status"');
});

it("draws a neighbour the snapshot does not hold by its id, disabled, with no actions", () => {
  const html = render({
    state: "free",
    dependsOn: [
      {
        id: "elsewhere" as never,
        task: undefined,
        title: "elsewhere",
        state: undefined,
        project: undefined,
      },
    ],
    blocks: [],
  });
  expect(html).toContain(
    '<li class="dependency-row" data-task-id="elsewhere">',
  );
  expect(html).toMatch(/<button[^>]*aria-label="Open elsewhere"[^>]*disabled/);
  expect(html).not.toContain("task-row-actions");
});

it("enables View Dependencies when openGraph is supplied and drops 'Not available yet' when both actions are live", () => {
  const free: DependencyLists = { state: "free", dependsOn: [], blocks: [] };
  const viewOnly = render(free, () => {});
  const viewBtn =
    viewOnly
      .match(/<button[^>]*>[\s\S]*?<\/button>/g)
      ?.find((b) => b.includes("View Dependencies")) ?? "";
  expect(viewBtn).not.toContain("aria-disabled");
  expect(viewBtn).not.toContain("title=");
  expect(viewOnly).toContain("<small>Not available yet</small>");
  expect(render(free, undefined, editing)).toContain(
    "<small>Not available yet</small>",
  );
  expect(render(free, () => {}, editing)).not.toContain("Not available yet");
});

it("draws Add dependency and View Dependencies disabled when neither is available", () => {
  const html = render({ state: "free", dependsOn: [], blocks: [] });
  const buttons = html.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? [];
  const add = buttons.find((button) => button.includes("Add dependency")) ?? "";
  const view =
    buttons.find((button) => button.includes("View Dependencies")) ?? "";
  for (const button of [add, view]) {
    expect(button).toContain('aria-disabled="true"');
    expect(button).toContain('title="Not available yet"');
  }
  expect(add).toContain('data-testid="dependency-add"');
  expect(html).toContain("<small>Not available yet</small>");
});
