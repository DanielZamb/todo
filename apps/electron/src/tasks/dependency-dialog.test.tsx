import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopSession } from "../App.tsx";
import type { Task } from "./commands.ts";
import {
  DependencyDialog,
  DependencyDialogBody,
  type DependencyEditing,
  Failure,
} from "./dependency-dialog.tsx";
import type { FailureView } from "./dependency-presentation.ts";
import { DependencySummary } from "./dependency-summary.tsx";
import { fixtureTask } from "./task-fixture.ts";

// The Dependency dialog as markup (P1 8ee817a3): the entry in the Dependencies tab, the dialog's body for a Task with linked
// Tasks, and the refusal it shows. What a press writes is proven where it is decided (dependency-choices.test.ts); what the
// window does is the native journey's.
const id = (name: string) => name as Task["id"];
const root = fixtureTask({ id: id("root"), title: "Prepare launch notes" });
const post = fixtureTask({
  id: id("post"),
  title: "Publish the launch post",
  project_id: "launch" as never,
});
const done = fixtureTask({
  id: id("done"),
  title: "Ship the hotfix",
  status: "done",
});
const shipped = fixtureTask({
  id: id("shipped"),
  title: "Ship the 2.3 hotfix",
  status: "done",
  project_id: "launch" as never,
});
const dropped = fixtureTask({
  id: id("dropped"),
  title: "Dropped idea",
  status: "cancelled",
});
const snapshot = {
  profile_id: "profile-1",
  tasks: new Map(
    [root, post, done, dropped, shipped].map((task) => [task.id, task]),
  ),
  dependencies: new Map([
    [
      "root>post",
      { profile_id: "profile-1", dependent_id: root.id, blocker_id: post.id },
    ],
    [
      "root>shipped",
      {
        profile_id: "profile-1",
        dependent_id: root.id,
        blocker_id: shipped.id,
      },
    ],
    [
      "root>dropped",
      {
        profile_id: "profile-1",
        dependent_id: root.id,
        blocker_id: dropped.id,
      },
    ],
    [
      "done>root",
      { profile_id: "profile-1", dependent_id: done.id, blocker_id: root.id },
    ],
  ]),
  catalog: { projects: [{ id: "launch", name: "Launch" }] },
} as unknown as ProfileSnapshot;
const session = {
  submitTaskIntent: () => undefined,
  queryTasks: () => undefined,
} as unknown as DesktopSession;
const editing = (over: Partial<DependencyEditing> = {}): DependencyEditing => ({
  session,
  snapshot,
  task: root,
  canWrite: true,
  ...over,
});

const lists = {
  state: "ready" as const,
  dependsOn: [],
  blocks: [],
};
const summary = (
  props: Partial<Parameters<typeof DependencySummary>[0]> = {},
) =>
  renderToStaticMarkup(
    <DependencySummary
      lists={lists}
      open={() => undefined}
      copyText={async () => undefined}
      {...props}
    />,
  );

it("keeps Add dependency off, with its reason, where the editor offers no dialog", () => {
  const html = summary();
  expect(html).toContain('data-testid="dependency-add"');
  expect(html).toContain('aria-disabled="true"');
  expect(html).toContain('title="Not available yet"');
});

it("turns Add dependency into the dialog's trigger when the editor can write", () => {
  const html = summary({ editing: editing() });
  expect(html).toContain('data-slot="dialog-trigger"');
  expect(html).toContain('aria-haspopup="dialog"');
  expect(html).toContain("Add dependency");
  const trigger = html.match(
    /<span class="dependency-dialog-trigger">.*?<\/span>/,
  )?.[0];
  expect(trigger).toBeDefined();
  expect(trigger).not.toContain("disabled");
  // The graph is still not built: its button and the note are the two that say so.
  expect(html.match(/Not available yet/g)).toHaveLength(2);
});

it("disables the trigger and says why when the Task cannot be written to", () => {
  const html = renderToStaticMarkup(
    <DependencyDialog
      {...editing({
        canWrite: false,
        reason: "Save or discard your changes first.",
      })}
    />,
  );
  expect(html).toContain('title="Save or discard your changes first."');
  expect(html).toContain('disabled=""');
});

it("leaves the trigger on when it can write, with no title", () => {
  const html = renderToStaticMarkup(<DependencyDialog {...editing()} />);
  expect(html).not.toContain("title=");
  expect(html).not.toContain("disabled");
});

const body = (props: DependencyEditing = editing()) =>
  renderToStaticMarkup(
    <Dialog open>
      <DependencyDialogBody {...props} />
    </Dialog>,
  );

it("titles the dialog with the Task, in the direction it opens on, and names the control and the search", () => {
  const html = body();
  expect(html).toContain("Prepare launch notes depends on…");
  expect(html).toContain("Dependency direction");
  expect(html).toContain("Depends on");
  expect(html).toContain("Blocks");
  expect(html).toContain('aria-label="Search Tasks in this Profile"');
  expect(html).toContain("Changes save immediately.");
});

it("lists the Tasks the root depends on, checked, with their Project, and nothing else before a search", () => {
  const html = body();
  expect(html).toContain('data-testid="dependency-choice-post"');
  expect(html).toContain("Publish the launch post");
  // Candidate 16's label: the Status, always, then the Project.
  expect(html).toContain("open · Launch");
  // A cancelled Task says Cancelled and a done one says done, as candidate 16's label does: every Task is a candidate, so the Status is how a choice reads.
  expect(html).toContain("Cancelled");
  expect(html).toContain("done · Launch");
  // The Task that depends on the root is the other direction's, and the root is never a choice.
  expect(html).not.toContain('data-testid="dependency-choice-done"');
  expect(html).not.toContain('data-testid="dependency-choice-root"');
});

// The stylesheet hides the region with `:empty` (c16 draws it only when it has something to say, and an empty block still adds a flex gap).
// `:empty` fails on any child node, a stray text one included, so the markup must hold nothing between the tags.
it("renders the notices region with no child at all when there is nothing to say", () => {
  expect(body()).toContain('<div class="dependency-notices"></div>');
});

// Batch… is not built. An unavailable control looks unavailable and says so in words, not only in a tooltip.
it("says visibly that Batch… is not available yet, ties the words to the button, and marks it for the dimmed style", () => {
  const html = body();
  const note = html.match(
    /<small class="dependency-unavailable-note" id="([^"]+)">Not available yet<\/small>/,
  );
  expect(note).not.toBeNull();
  const batch = html.match(/<button[^>]*>Batch…<\/button>/)?.[0] ?? "";
  expect(batch).toContain('aria-disabled="true"');
  expect(batch).toContain("dependency-unavailable");
  expect(batch).toContain(`aria-describedby="${note?.[1]}"`);
  expect(html).toContain('data-testid="dependency-picker-close"');
});

it("keeps Batch off with its reason and offers Close", () => {
  const html = body();
  expect(html).toContain("Batch…");
  expect(html).toContain('title="Not available yet"');
  expect(html).toContain('data-testid="dependency-picker-close"');
});

const choice = (html: string, name: string) =>
  html.match(
    new RegExp(`<[^>]*data-testid="dependency-choice-${name}"[^>]*>`),
  )?.[0] ?? "";

it("checks a linked Task's box and leaves it on while the Task can be written to", () => {
  const box = choice(body(), "post");
  expect(box).toContain('aria-checked="true"');
  expect(box).not.toContain("data-disabled");
});

it("names each box by the Task's title and describes it by the Status line, so the name is the title alone", () => {
  const html = body();
  const box = choice(html, "post");
  const labelled = /aria-labelledby="([^"]+)"/.exec(box)?.[1];
  const described = /aria-describedby="([^"]+)"/.exec(box)?.[1];
  expect(labelled).toMatch(/-title-post$/);
  expect(described).toMatch(/-meta-post$/);
  expect(html).toContain(`id="${labelled}"`);
  expect(html).toContain(`id="${described}"`);
  expect(
    html.match(
      new RegExp(`id="${labelled}"[^>]*>(?:<[^>]+>)*Publish the launch post`),
    ),
  ).not.toBeNull();
  expect(
    html.match(new RegExp(`id="${described}"[^>]*>open · Launch`)),
  ).not.toBeNull();
});

it("turns every box off when the Task cannot be written to", () => {
  expect(choice(body(editing({ canWrite: false })), "post")).toContain(
    "data-disabled",
  );
});

it("says the dialog is read-only when the Task cannot be written to", () => {
  expect(body(editing({ canWrite: false }))).toContain(
    "Dependencies are read-only while offline or writes are unavailable.",
  );
});

const failure = (over: Partial<FailureView> = {}): FailureView => ({
  kind: "refused",
  message: "This Dependency would create a loop. Choose another Task.",
  detail: "error 2 - validation or usage",
  witnesses: [],
  loop: false,
  ...over,
});
const render = (view: FailureView, attempted?: Task) =>
  renderToStaticMarkup(
    <Failure
      view={view}
      attempted={attempted && { task: attempted, action: "add" }}
      onReload={() => undefined}
      onDismiss={() => undefined}
    />,
  );

it("says which Task a refusal is about, why, and the code line, with a Dismiss", () => {
  const html = render(failure(), post);
  expect(html).toContain("Can&#x27;t add Publish the launch post.");
  expect(html).toContain(
    "This Dependency would create a loop. Choose another Task.",
  );
  expect(html).toContain("error 2 - validation or usage");
  expect(html).toContain('aria-label="Dismiss"');
  expect(html).not.toContain("Reload");
});

it("answers a Conflict with Reload and no Dismiss", () => {
  const html = render(
    failure({
      kind: "conflict",
      message:
        "This Task changed. Reload its Dependencies before trying again.",
      detail: undefined,
    }),
    post,
  );
  expect(html).toContain('data-testid="dependency-reload"');
  expect(html).toContain("Reload");
  expect(html).not.toContain('aria-label="Dismiss"');
});

it("draws a loop's Tasks with arrows between them, and a blocker with its Status", () => {
  const loop = render(
    failure({
      loop: true,
      witnesses: [
        { id: id("a"), title: "Alpha" },
        { id: id("b"), title: "Beta" },
        { id: id("a"), title: "Alpha" },
      ],
    }),
  );
  expect(loop).toContain('data-loop="true"');
  expect(loop.match(/→ /g)).toHaveLength(2);
  const blockers = render(
    failure({
      witnesses: [
        { id: id("b"), title: "Beta", status: "open" },
        { id: id("c"), title: "Gamma", status: "cancelled" },
      ],
    }),
  );
  expect(blockers).toContain("Beta · open");
  expect(blockers).toContain("Gamma · Cancelled");
  expect(blockers).not.toContain("→");
});

it("shows the server's advice for too many Dependencies", () => {
  expect(
    render(failure({ advice: "This Task depends on 14 Tasks." })),
  ).toContain("This Task depends on 14 Tasks.");
});
