import { expect, it } from "@effect/vitest";
import type { ActedOpLogEntry } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import {
  actedHistory,
  instant,
} from "../../../../packages/contract/test/fixture/data.ts";
import { HistoryRecord } from "./history-record.tsx";

const [edited, rejected] = actedHistory;
if (edited?.outcome !== "committed" || edited.event.kind !== "TaskEdited")
  throw new Error("Expected a committed edit in the History fixture.");
if (
  rejected?.outcome !== "rejected" ||
  rejected.event.kind !== "TaskAttemptRejected"
)
  throw new Error("Expected a rejected edit in the History fixture.");
const { actor, actor_kind, profile, seq, event } = edited;
const task = event.before;
const fields = { entity_version: 1, occurred_at: event.occurred_at } as const;
const at = Date.parse(instant);
const render = (entry: ActedOpLogEntry, now = at) =>
  renderToStaticMarkup(<HistoryRecord entry={entry} now={now} />);

it("labels creation and identifies the source of a copied Task", () => {
  const created = {
    ...fields,
    kind: "TaskCreated",
    task,
    series: null,
    project: null,
    tags: [],
  } as const;
  expect(render({ ...edited, event: created })).toContain(
    "<strong>Created</strong>",
  );
  expect(
    render({
      ...edited,
      event: {
        ...created,
        copied_from: {
          profile_id: task.profile_id,
          profile_name: "Launch",
          source_task_id: task.id,
        },
      },
    }),
  ).toContain("<strong>Copied from Launch / task-1</strong>");
});

it("distinguishes a Move from a Revert in both Profiles", () => {
  for (const kind of ["TaskMovedIn", "TaskMovedOut"] as const) {
    const moved = {
      ...fields,
      kind,
      move_id: "scratch-move",
      task,
      original_seq: null,
    };
    expect(render({ ...edited, event: moved })).toContain(
      "<strong>Moved</strong>",
    );
    expect(
      render({ ...edited, event: { ...moved, original_seq: seq } }),
    ).toContain("<strong>Reverted</strong>");
  }
  expect(
    render({
      ...edited,
      event: {
        ...fields,
        kind: "TaskReverted",
        original_seq: seq,
        tasks: [],
        series: [],
      },
    }),
  ).toContain("<strong>Reverted</strong>");
});

it("puts the attempted change and mapped rejection reason on the card", () => {
  const html = render(rejected);
  expect(html).toContain("<strong>Edited</strong>");
  expect(html).toContain(
    "<p>Rejected attempt. The task changed before this attempt was saved.</p>",
  );
  expect(render({ ...rejected, reason: "unknown" })).toContain(
    "<p>Rejected attempt. This attempt could not be saved.</p>",
  );
  expect(render(edited)).not.toContain("Rejected attempt.");
});

it("keeps the attempted or original label for redacted History", () => {
  const erased = {
    ...fields,
    kind: "TaskHistoryRedacted",
    original_kind: "TaskAttemptRejected",
    attempted_kind: "TaskCompleted",
    task_ids: [task.id],
    replay: {
      tasks: [],
      series: [],
      projects: [],
      tags: [],
      versions: [],
      series_versions: [],
    },
  } as const;
  const row = {
    actor,
    actor_kind,
    profile,
    seq,
    from_version: null,
    to_version: null,
    outcome: "committed",
    reason: null,
  } as const;
  const redacted = render({ ...row, event: erased });
  expect(redacted).toContain("<strong>Completed</strong>");
  expect(redacted).toContain("<p>Content erased by Purge.</p>");
  expect(
    render({ ...row, event: { ...erased, attempted_kind: null } }),
  ).toContain("<strong>Change attempted</strong>");
  expect(
    render({
      ...row,
      event: { ...erased, original_kind: "TaskCreated", attempted_kind: null },
    }),
  ).toContain("<strong>Created</strong>");
});

it("shows relative time and exposes the absolute local time in the tooltip", () => {
  // The view follows the system's language, so the test asks it for the words.
  const local = new Intl.DateTimeFormat(undefined, {
    dateStyle: "full",
    timeStyle: "long",
  }).format(new Date(instant));
  const relative = new Intl.RelativeTimeFormat(undefined, {
    numeric: "always",
  });
  const html = render(edited, at + 3_600_000);
  expect(html).toContain('data-seq="2"');
  expect(html).toContain(
    `<time dateTime="2026-11-21T09:19:48Z" title="${local}">${relative.format(-1, "hour")}</time>`,
  );
  expect(render(edited, at + 59_999)).toContain(">Just now</time>");
  expect(render(edited, at - 60_000)).toContain(
    `>${relative.format(1, "minute")}</time>`,
  );
});

// Round 4, fix round 1: an entry says what it changed, who did it, and what it names.
const context = {
  task: "task-1",
  title: (id: string) => (id === "task-2" ? "Publish the launch post" : id),
};
const draw = (entry: ActedOpLogEntry, reverted = new Set<number>()) =>
  renderToStaticMarkup(
    <HistoryRecord
      entry={entry}
      now={at}
      context={context}
      reverted={reverted}
    />,
  );

it("draws actor kind and token label without leaking opaque credential ids, falling back on unknown rows", () => {
  expect(
    draw({ ...edited, actor: "owner", actor_kind: "owner" } as ActedOpLogEntry),
  ).toContain('<p class="history-actor">by owner</p>');

  const tokenHtml = draw(rejected);
  expect(tokenHtml).toContain('<p class="history-actor">by token ci</p>');
  expect(tokenHtml).not.toContain("01234567");

  const unlabelledTokenHtml = draw({
    ...edited,
    actor: "3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10",
    actor_kind: "token",
  } as ActedOpLogEntry);
  expect(unlabelledTokenHtml).toContain(
    '<p class="history-actor">by token</p>',
  );
  expect(unlabelledTokenHtml).not.toContain("3f9b6c1e");

  const sessionHtml = draw({
    ...edited,
    actor: "3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10",
    actor_kind: "session",
  } as ActedOpLogEntry);
  expect(sessionHtml).toContain('<p class="history-actor">by session</p>');
  expect(sessionHtml).not.toContain("3f9b6c1e");

  expect(
    draw({
      ...edited,
      actor: "scheduler",
      actor_kind: "scheduler",
    } as ActedOpLogEntry),
  ).toContain('<p class="history-actor">by scheduler</p>');
  expect(
    draw({
      ...edited,
      actor: "anonymous",
      actor_kind: "anonymous",
    } as ActedOpLogEntry),
  ).toContain('<p class="history-actor">by anonymous</p>');

  expect(
    draw({
      ...edited,
      actor: "3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10",
      actor_kind: "unknown",
    } as ActedOpLogEntry),
  ).toContain(
    '<p class="history-actor" title="3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10">by 3f9b6c1e</p>',
  );
  expect(
    draw({
      ...edited,
      actor: "snapshot-restore",
      actor_kind: "unknown",
    } as ActedOpLogEntry),
  ).toContain('<p class="history-actor">by snapshot-restore</p>');
  expect(
    draw({ ...edited, actor: "", actor_kind: "unknown" } as ActedOpLogEntry),
  ).toContain('<p class="history-actor">by unknown</p>');
});

it("draws a field change as the old value struck through, then the new one", () => {
  const html = draw({
    ...edited,
    event: {
      ...event,
      before: { ...task, title: "Before" },
      after: { ...task, title: "After" },
    },
  } as ActedOpLogEntry);
  expect(html).toContain(
    '<dl class="history-changes"><div><dt>Title</dt><dd><del>Before</del><span aria-hidden="true"> → </span><span class="sr-only"> changed to </span><span>After</span></dd></div></dl>',
  );
});

it("draws a dependency line with the titles it is given and the subject of another Task's event", () => {
  const html = draw({
    ...edited,
    event: {
      ...fields,
      kind: "TaskCreated",
      entity_version: 2 as const,
      task: {
        ...task,
        id: "task-2" as never,
        title: "Publish the launch post",
      },
      series: null,
      project: null,
      tags: [],
      dependencies: {
        added: [{ dependent_id: "task-2", blocker_id: "task-1" }],
        removed: [],
        versions: [],
      },
    },
  } as never);
  expect(html).toContain(
    '<p class="history-subject">Publish the launch post</p>',
  );
  expect(html).toContain(
    '<p class="history-line">Added: Publish the launch post depends on task-1</p>',
  );
});

it("offers interactive Revert on an entry that can be reverted and renders inline refusals", () => {
  const html = draw(edited);
  expect(html).toContain('<div class="history-revert">');
  expect(html).toContain('data-testid="revert-button"');
  expect(html).toContain(">Revert</button>");
  expect(html).not.toContain("Not available yet");

  const offlineHtml = renderToStaticMarkup(
    <HistoryRecord
      entry={edited}
      now={at}
      context={context}
      revert={{
        canWrite: false,
        hasVersion: true,
        onRevert: () => {},
        onReload: () => {},
        onDismissRefusal: () => {},
      }}
    />,
  );
  expect(offlineHtml).toMatch(/data-testid="revert-button"[^>]*disabled=""/);
  expect(offlineHtml).toContain("<small>Offline</small>");

  const refusedHtml = renderToStaticMarkup(
    <HistoryRecord
      entry={edited}
      now={at}
      context={context}
      revert={{
        canWrite: true,
        hasVersion: true,
        refusal: {
          seq,
          kind: "conflict",
          message:
            "The Task changed to Version 4. Reload History before reverting.",
          witnesses: [],
          loop: false,
        },
        onRevert: () => {},
        onReload: () => {},
        onDismissRefusal: () => {},
      }}
    />,
  );
  expect(refusedHtml).toContain('data-testid="revert-refusal"');
  expect(refusedHtml).toContain('data-testid="revert-reload"');
  expect(refusedHtml).toContain("Reload History before reverting.");

  expect(draw(edited, new Set([seq]))).not.toContain("history-revert");
  expect(draw(rejected)).not.toContain("history-revert");
});
