import { expect, it } from "@effect/vitest";
import type { OpLogEntry } from "@todo/contract";
import {
  actorText,
  canRevert,
  type EntryContext,
  entryLines,
  historyTime,
  revertedSequences,
} from "./history-content.ts";

const titles: Record<string, string> = {
  notes: "Prepare launch notes",
  post: "Publish the launch post",
  checklist: "Write the release checklist",
};
const context: EntryContext = {
  task: "notes",
  title: (id) => titles[id] ?? id,
  locale: "en-US",
};

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  id: "notes",
  title: "Prepare launch notes",
  description: null,
  project_id: null,
  priority: "P1",
  source: "manual",
  tags: [],
  due_at: null,
  scheduled_at: null,
  energy: null,
  estimate_min: null,
  status: "open",
  ...overrides,
});
const entry = (
  event: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) =>
  ({
    seq: 7,
    actor: "owner",
    outcome: "committed",
    reason: null,
    event: { entity_version: 1, occurred_at: "2026-11-21T00:00:00Z", ...event },
    ...extra,
  }) as never as OpLogEntry;
const edited = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) =>
  entry({
    kind: "TaskEdited",
    before: snapshot(before),
    after: snapshot(after),
    series_before: null,
    series_after: null,
    project_before: null,
    project_after: null,
    tags_before: [],
    tags_after: [],
    ...extra,
  });
const change = (field: string, before: string, after: string) => ({
  kind: "change",
  field,
  before,
  after,
});

// "Nov 24, 2026 at 9:00 AM" in one release of the runtime's locale data, "Nov 24, 2026, 9:00 AM" in another.
const dateAndTime = (instant: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  })
    .format(new Date(instant))
    .replaceAll("\u202f", " ");

it("draws one row for each field an edit changed, old then new, as candidate 16 does", () => {
  expect(
    entryLines(
      edited(
        { description: "Summarize the changes." },
        {
          title: "Prepare the launch notes",
          description: "Summarize the three headline changes.",
          priority: "P2",
          source: "api",
          energy: 4,
          estimate_min: 90,
        },
      ),
      context,
    ),
  ).toEqual([
    change("Title", "Prepare launch notes", "Prepare the launch notes"),
    change(
      "Description",
      '"Summarize the changes."',
      '"Summarize the three headline changes."',
    ),
    change("Priority", "P1", "P2"),
    change("Source", "manual", "api"),
    change("Energy", "None", "4"),
    change("Estimate", "None", "90 min"),
  ]);
  expect(entryLines(edited({}, {}), context)).toEqual([]);
});

it("draws Project and Tags by name, Tags sorted", () => {
  expect(
    entryLines(
      edited(
        { project_id: null, tags: [] },
        { project_id: "p1", tags: ["t2", "t1"] },
        {
          project_after: { name: "Launch" },
          tags_after: [{ name: "writing" }, { name: "ops" }],
        },
      ),
      context,
    ),
  ).toEqual([
    change("Project", "None", '"Launch"'),
    change("Tags", "None", '"ops", "writing"'),
  ]);
});

it("draws a Project change from the name it had to the name it has, and a Tags change that keeps the count", () => {
  expect(
    entryLines(
      edited(
        { project_id: "p0", tags: ["t1", "t2"] },
        { project_id: "p1", tags: ["t1", "t3"] },
        {
          project_before: { name: "Website" },
          project_after: { name: "Launch" },
          tags_before: [{ name: "ops" }, { name: "review" }],
          tags_after: [{ name: "ops" }, { name: "writing" }],
        },
      ),
      context,
    ),
  ).toEqual([
    change("Project", '"Website"', '"Launch"'),
    change("Tags", '"ops", "review"', '"ops", "writing"'),
  ]);
  // The same Tags in another order are no change.
  expect(
    entryLines(edited({ tags: ["t1", "t2"] }, { tags: ["t2", "t1"] }), context),
  ).toEqual([]);
});

it("draws Due and Scheduled in the value's own zone, a date as a date", () => {
  expect(
    entryLines(
      edited(
        { due_at: null },
        {
          due_at: { kind: "date", date: "2026-11-25" },
          scheduled_at: {
            kind: "instant",
            utc: "2026-11-24T14:00:00Z",
            time_zone: "America/Bogota",
          },
        },
      ),
      context,
    ),
  ).toEqual([
    change("Due", "None", "Nov 25, 2026"),
    change(
      "Scheduled",
      "None",
      `${dateAndTime("2026-11-24T14:00:00Z", "America/Bogota")} · America/Bogota`,
    ),
  ]);
  expect(historyTime(null, "en-US")).toBe("None");
});

it("draws a Recurrence change with its rule, start and excluded dates, and a deleted Series as None", () => {
  const series = (deleted: string | null) => ({
    deleted_at: deleted,
    recurrence: {
      rrule: "FREQ=WEEKLY;BYDAY=MO",
      dtstart: { kind: "date", date: "2026-11-23" },
      exdate: [{ kind: "date", date: "2026-11-30" }],
    },
  });
  expect(
    entryLines(
      edited({}, {}, { series_before: null, series_after: series(null) }),
      context,
    ),
  ).toEqual([
    change(
      "Recurrence",
      "None",
      "FREQ=WEEKLY;BYDAY=MO; starts Nov 23, 2026; excludes Nov 30, 2026",
    ),
  ]);
  expect(
    entryLines(
      edited(
        {},
        {},
        {
          series_before: series(null),
          series_after: series("2026-11-22T00:00:00Z"),
        },
      ),
      context,
    ),
  ).toEqual([
    change(
      "Recurrence",
      "FREQ=WEEKLY;BYDAY=MO; starts Nov 23, 2026; excludes Nov 30, 2026",
      "None",
    ),
  ]);
});

it("names an External id change and never shows its values", () => {
  const lines = entryLines(
    edited({ external_id: "release-planning-27" }, { external_id: "other-99" }),
    context,
  );
  expect(lines).toEqual([{ kind: "note", text: "External id changed" }]);
  expect(JSON.stringify(lines)).not.toContain("release-planning");
});

it("tells this Task's own creation from another Task's: the own one draws its initial values, the other its title", () => {
  const created = (task: object, extra: object = {}) =>
    entry({ kind: "TaskCreated", task, ...extra });
  expect(entryLines(created(snapshot()), context)).toEqual([
    { kind: "value", field: "Title", value: "Prepare launch notes" },
    { kind: "value", field: "Priority", value: "P1" },
  ]);
  const other = created(
    snapshot({ id: "post", title: "Publish the launch post" }),
    {
      entity_version: 2,
      dependencies: {
        added: [
          { dependent_id: "post", blocker_id: "notes" },
          { dependent_id: "post", blocker_id: "checklist" },
        ],
        removed: [],
      },
    },
  );
  expect(entryLines(other, context)).toEqual([
    { kind: "subject", text: "Publish the launch post" },
    {
      kind: "dependency",
      sign: "Added",
      dependent: "Publish the launch post",
      blocker: "Prepare launch notes",
    },
    {
      kind: "dependency",
      sign: "Added",
      dependent: "Publish the launch post",
      blocker: "Write the release checklist",
    },
  ]);
});

it("draws a Dependency added or removed with the titles the live snapshot gives, an id when it has none", () => {
  expect(
    entryLines(
      entry({
        kind: "DependencyAdded",
        dependent_id: "checklist",
        blocker_id: "notes",
      }),
      context,
    ),
  ).toEqual([
    {
      kind: "dependency",
      sign: "Added",
      dependent: "Write the release checklist",
      blocker: "Prepare launch notes",
    },
  ]);
  expect(
    entryLines(
      entry({
        kind: "DependencyRemoved",
        dependent_id: "gone",
        blocker_id: "notes",
      }),
      context,
    ),
  ).toEqual([
    {
      kind: "dependency",
      sign: "Removed",
      dependent: "gone",
      blocker: "Prepare launch notes",
    },
  ]);
});

it("draws the edges of a v2 deletion, move out or revert, and none for a v1 one", () => {
  const edges = {
    added: [],
    removed: [{ dependent_id: "post", blocker_id: "notes" }],
  };
  for (const kind of ["TaskDeleted", "TaskMovedOut", "TaskReverted"]) {
    const base = {
      kind,
      before: snapshot(),
      after: snapshot(),
      task: snapshot(),
      tasks: [],
      series: [],
      original_seq: 3,
    };
    expect(
      entryLines(
        entry({ ...base, entity_version: 2, dependencies: edges }),
        context,
      ).filter(({ kind: lineKind }) => lineKind === "dependency"),
    ).toEqual([
      {
        kind: "dependency",
        sign: "Removed",
        dependent: "Publish the launch post",
        blocker: "Prepare launch notes",
      },
    ]);
    expect(
      entryLines(entry({ ...base, entity_version: 1 }), context).filter(
        ({ kind: lineKind }) => lineKind === "dependency",
      ),
    ).toEqual([]);
  }
  expect(
    entryLines(
      entry({
        kind: "TaskReverted",
        entity_version: 1,
        original_seq: 3,
        tasks: [],
        series: [],
      }),
      context,
    ),
  ).toEqual([{ kind: "note", text: "Reverts change 3" }]);
});

it("draws an attachment added or removed by its label, name or kind, and never its target", () => {
  const link = {
    id: "a1",
    kind: "link",
    label: "Launch plan",
    url: "https://example.test/secret-plan",
  };
  const file = {
    id: "a2",
    kind: "file",
    name: "plan.pdf",
    path: "/secret/plan.pdf",
  };
  const bare = { id: "a3", kind: "image", path: "/secret/shot.png" };
  const lines = entryLines(
    entry({
      kind: "AttachmentAdded",
      before: snapshot({ attachments: [file] }),
      after: snapshot({ attachments: [file, link, bare] }),
    }),
    context,
  );
  expect(lines).toEqual([
    {
      kind: "attachment",
      sign: "Added",
      name: "Launch plan",
      attachment: "link",
    },
    {
      kind: "attachment",
      sign: "Added",
      name: "Attachment",
      attachment: "image",
    },
  ]);
  expect(JSON.stringify(lines)).not.toContain("secret");
  expect(
    entryLines(
      entry({
        kind: "AttachmentRemoved",
        before: snapshot({ attachments: [file, link] }),
        after: snapshot({ attachments: [link] }),
      }),
      context,
    ),
  ).toEqual([
    {
      kind: "attachment",
      sign: "Removed",
      name: "plan.pdf",
      attachment: "file",
    },
  ]);
});

it("draws the Status a completion, cancellation or reopening moved to", () => {
  for (const [kind, before, after] of [
    ["TaskCompleted", "open", "done"],
    ["TaskCancelled", "open", "cancelled"],
    ["TaskReopened", "done", "open"],
  ] as const)
    expect(
      entryLines(
        entry({
          kind,
          before: snapshot({ status: before }),
          after: snapshot({ status: after }),
        }),
        context,
      ),
    ).toEqual([{ kind: "status", before, after }]);
});

it("draws a Reminder's due time, a rejected attempt's witness message, and its violations when there is none", () => {
  expect(
    entryLines(
      entry({
        kind: "ReminderFired",
        task_id: "notes",
        due_at: "2026-11-21T15:00:00Z",
        task_version: 2,
        title: "Prepare launch notes",
      }),
      context,
    ),
  ).toEqual([
    {
      kind: "value",
      field: "Due",
      value: dateAndTime("2026-11-21T15:00:00Z", "UTC"),
    },
  ]);
  const rejected = (details: object | undefined) =>
    entry(
      {
        kind: "TaskAttemptRejected",
        attempted_kind: "DependencyAdded",
        task_id: "notes",
        violations: [{ field: "blocker_id", received: "x", code: "cycle" }],
        ...(details && { details }),
      },
      { outcome: "rejected", reason: "validation" },
    );
  expect(
    entryLines(
      rejected({
        witness: { message: "Adding this would make a cycle." },
        truncated: false,
        total: 1,
      }),
      context,
    ),
  ).toEqual([{ kind: "note", text: "Adding this would make a cycle." }]);
  expect(entryLines(rejected(undefined), context)).toEqual([
    { kind: "note", text: "blocker_id: cycle" },
  ]);
});

it("offers Revert for the entries c16 does, and not twice", () => {
  const committed = (seq: number, kind: string, extra: object = {}) =>
    entry({ kind, ...extra }, { seq });
  const entries = [
    committed(1, "TaskCreated"),
    committed(2, "TaskEdited"),
    committed(3, "TaskReverted", { original_seq: 2 }),
    committed(4, "TaskCompleted"),
    committed(5, "TaskPurged"),
    entry({ kind: "TaskAttemptRejected" }, { seq: 6, outcome: "rejected" }),
    committed(7, "TaskMovedIn", { original_seq: null }),
    committed(8, "TaskMovedIn", { original_seq: 4 }),
  ];
  const reverted = revertedSequences(entries);
  expect([...reverted].sort()).toEqual([2, 4]);
  // A rejected attempt is never offered Revert, whatever its kind says.
  expect(
    canRevert(
      entry({ kind: "TaskEdited" }, { seq: 9, outcome: "rejected" }),
      reverted,
    ),
  ).toBe(false);
  expect(entries.map((each) => canRevert(each, reverted))).toEqual([
    false, // created
    false, // edited, reverted by 3
    true, // a revert can itself be reverted
    false, // completed, reverted by the move in 8
    false, // purged
    false, // rejected
    true, // moved in
    true, // moved in that reverts
  ]);
});

it("formats each actor_kind cleanly and hides credential ids when kind is known", () => {
  expect(actorText({ actor: "owner", actor_kind: "owner" })).toEqual({
    text: "owner",
  });
  expect(actorText({ actor: "snapshot-restore", actor_kind: "owner" })).toEqual(
    {
      text: "owner",
    },
  );
  expect(
    actorText({
      actor: "0123456789abcdef0123456789abcdef",
      actor_kind: "token",
      actor_label: "ci",
    }),
  ).toEqual({ text: "token ci" });
  expect(
    actorText({
      actor: "tok_99999999",
      actor_kind: "token",
      actor_label: "  Release bot  ",
    }),
  ).toEqual({ text: "token Release bot" });
  expect(
    actorText({
      actor: "0123456789abcdef0123456789abcdef",
      actor_kind: "token",
    }),
  ).toEqual({ text: "token" });
  expect(
    actorText({
      actor: "0123456789abcdef0123456789abcdef",
      actor_kind: "token",
      actor_label: "   ",
    }),
  ).toEqual({ text: "token" });
  expect(
    actorText({
      actor: "3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10",
      actor_kind: "session",
    }),
  ).toEqual({ text: "session" });
  expect(
    actorText({
      actor: "3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10",
      actor_kind: "session",
      actor_label: "ignored" as never,
    }),
  ).toEqual({ text: "session" });
  expect(actorText({ actor: "scheduler", actor_kind: "scheduler" })).toEqual({
    text: "scheduler",
  });
  expect(actorText({ actor: "anonymous", actor_kind: "anonymous" })).toEqual({
    text: "anonymous",
  });

  for (const literal of ["owner", "anonymous", "scheduler", "snapshot-restore"])
    expect(actorText({ actor: literal, actor_kind: "unknown" })).toEqual({
      text: literal,
    });
  expect(
    actorText({
      actor: "3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10",
      actor_kind: "unknown",
    }),
  ).toEqual({
    text: "3f9b6c1e",
    title: "3f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10",
  });
  expect(actorText({ actor: "cli-v9", actor_kind: "unknown" })).toEqual({
    text: "cli-v9",
  });
  expect(actorText({ actor: "   ", actor_kind: "unknown" })).toEqual({
    text: "unknown",
  });
});
