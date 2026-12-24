import { expect, it } from "@effect/vitest";
import {
  HttpRefusal,
  type IntentOutcome,
  type ProfileSnapshot,
} from "@todo/client-core";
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
import {
  finishWrite,
  openDependencyDialog,
  startWrite,
} from "./dependency-dialog-state.ts";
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
  busy: false,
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

it("offers an active Batch… trigger alongside Close", () => {
  const html = body();
  const batch = html.match(/<button[^>]*>Batch…<\/button>/)?.[0] ?? "";
  expect(batch).toContain('data-testid="dependency-batch-open"');
  expect(batch).not.toContain('aria-disabled="true"');
  expect(html).toContain('data-testid="dependency-picker-close"');
});

it("keeps Batch… enabled when writes are idle and labels Close", () => {
  const html = body();
  expect(html).toContain("Batch…");
  expect(html).not.toContain("Not available yet");
  expect(html).toContain('data-testid="dependency-picker-close"');
});

// The row a refusal is about carries the card's own colour role: danger for a refused write, caution for a Conflict.
const refusedAt = (status: number) =>
  finishWrite(startWrite(openDependencyDialog(), post.id, true), {
    candidate: post.id,
    checked: true,
    dependent: root.id,
    task: post,
    outcome: {
      kind: "refused",
      reason: "x",
      current: null,
      refusal: new HttpRefusal(status, {}),
    } as IntentOutcome,
    tasks: [root, post],
  });
const withRefusal = (status: number) =>
  renderToStaticMarkup(
    <Dialog open>
      <DependencyDialogBody {...editing()} initial={refusedAt(status)} />
    </Dialog>,
  );

it("marks the row a refusal is about with the card's role: danger for a refused write", () => {
  const html = withRefusal(422);
  expect(html).toContain('data-role="danger"');
  const row = choice(html, "post");
  expect(row).toContain('aria-invalid="true"');
  expect(row).toContain('data-failure-role="danger"');
  expect(choice(html, "done")).not.toContain("aria-invalid");
});

it("marks the row a Conflict is about with the caution role", () => {
  const html = withRefusal(409);
  expect(html).toContain('data-role="caution"');
  const row = choice(html, "post");
  expect(row).toContain('aria-invalid="true"');
  expect(row).toContain('data-failure-role="caution"');
});

it("marks no row when nothing was refused", () => {
  expect(choice(body(), "post")).not.toContain("aria-invalid");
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

const readOnly =
  "Dependencies are read-only while offline or writes are unavailable.";

it("says the dialog is read-only when the Task cannot be written to", () => {
  expect(body(editing({ canWrite: false }))).toContain(readOnly);
});

// A write in flight, the dialog's own included, makes the Task busy: its rows are held, but nothing is read-only or offline.
it("holds the rows, and does not say read-only, while a write on the Task is in flight", () => {
  const html = body(editing({ busy: true }));
  expect(html).not.toContain(readOnly);
  expect(choice(html, "post")).toContain("disabled");
  const idle = body(editing());
  expect(idle).not.toContain(readOnly);
  expect(choice(idle, "post")).not.toContain("disabled");
});

it("holds the rows and says read-only when the Task cannot be written to, busy or not", () => {
  for (const busy of [false, true]) {
    const html = body(editing({ canWrite: false, busy }));
    expect(html).toContain(readOnly);
    expect(choice(html, "post")).toContain("disabled");
  }
});

it("turns the Add button off while a write is in flight, and says why", () => {
  const html = renderToStaticMarkup(
    <DependencyDialog
      {...editing({ busy: true, reason: "A change is still being saved." })}
    />,
  );
  expect(html).toContain('title="A change is still being saved."');
  expect(html).toContain('disabled=""');
});

// c16 draws an empty search as a centred title in a tall block.
it("draws no matching Tasks as c16's centred block", () => {
  const html = body(editing({ task: post }));
  expect(html).toContain('<p class="dependency-empty">No matching Tasks</p>');
});

const failure = (over: Partial<FailureView> = {}): FailureView => ({
  kind: "refused",
  message: "This Dependency would create a loop. Choose another Task.",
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
  expect(html).not.toMatch(/error\s*\d/iu);
  expect(html).not.toContain("validation or usage");
  expect(html).toContain('aria-label="Dismiss"');
  expect(html).toContain("dependency-failure-dismiss");
  expect(html).toContain('data-role="danger"');
  expect(html).not.toContain("Reload");
});

// The product's own line only: no raw error code and no exit meaning on any card, whatever its kind.
it("draws no raw error code or exit meaning on any card", () => {
  const cards: FailureView[] = [
    failure(),
    failure({
      loop: true,
      witnesses: [
        { id: id("a"), title: "Alpha" },
        { id: id("a"), title: "Alpha" },
      ],
    }),
    failure({
      kind: "conflict",
      message:
        "This Task changed. Reload its Dependencies before trying again.",
    }),
    failure({
      kind: "message",
      message: "Couldn't update Dependencies. Try again.",
    }),
  ];
  for (const card of cards) {
    const html = render(card, post);
    expect(html).not.toMatch(/error\s*\d/iu);
    expect(html).not.toContain("validation or usage");
    expect(html).not.toContain("dependency-failure-detail");
  }
});

it("answers a Conflict with Reload and no Dismiss", () => {
  const html = render(
    failure({
      kind: "conflict",
      message:
        "This Task changed. Reload its Dependencies before trying again.",
    }),
    post,
  );
  expect(html).toContain('data-testid="dependency-reload"');
  expect(html).toContain("Reload");
  expect(html).toContain('data-role="caution"');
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

it("supports controlled open/close without trigger for graph editing of non-root Tasks and preserves Conflict and refusal states", () => {
  const closedHtml = renderToStaticMarkup(
    <DependencyDialog
      session={session}
      snapshot={snapshot}
      task={done}
      open={false}
      hideTrigger
      canWrite
      busy={false}
    />,
  );
  expect(closedHtml).toContain('class="dependency-dialog-anchor"');
  expect(closedHtml).not.toContain('data-testid="dependency-add"');
  expect(closedHtml).not.toContain('data-testid="dependency-picker"');

  const openHtml = renderToStaticMarkup(
    <DependencyDialog
      session={session}
      snapshot={snapshot}
      task={done}
      open
      hideTrigger
      canWrite
      busy={false}
    />,
  );
  expect(openHtml).toContain("Ship the hotfix depends on…");
  expect(openHtml).not.toContain('data-testid="dependency-add"');

  const conflictHtml = renderToStaticMarkup(
    <DependencyDialog
      session={session}
      snapshot={snapshot}
      task={done}
      open
      hideTrigger
      canWrite
      busy={false}
      initial={refusedAt(409)}
    />,
  );
  expect(conflictHtml).toContain('data-testid="dependency-reload"');
  expect(conflictHtml).toContain('data-role="caution"');
});

it("draws the first rows of a long list and says each one's place in all of it", () => {
  const waiting = Array.from({ length: 200 }, (_, index) =>
    fixtureTask({
      id: id(`w-${String(index).padStart(3, "0")}`),
      title: `Waiting ${index}`,
    }),
  );
  const long = {
    ...snapshot,
    tasks: new Map([root, ...waiting].map((task) => [task.id, task])),
    dependencies: new Map(
      waiting.map(({ id: dependent }) => [
        `${dependent}>root`,
        {
          profile_id: "profile-1",
          dependent_id: dependent,
          blocker_id: root.id,
        },
      ]),
    ),
  } as unknown as ProfileSnapshot;
  const html = renderToStaticMarkup(
    <Dialog open>
      <DependencyDialogBody
        {...editing({ snapshot: long })}
        task={root}
        initial={{ ...openDependencyDialog(), direction: "blocks" }}
      />
    </Dialog>,
  );
  expect(html.match(/data-testid="dependency-choice-/gu)).toHaveLength(60);
  expect(html).toContain('<li aria-posinset="60" aria-setsize="200">');
  expect(html).toContain("Waiting 59");
  expect(html).not.toContain("Waiting 60");
});
