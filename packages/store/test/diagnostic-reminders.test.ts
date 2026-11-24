import { expect, it } from "@effect/vitest";
import {
  readLastReminderFired,
  readPendingReminders,
} from "../src/diagnostics/reminders.ts";
import { diagnosticDatabase } from "./diagnostic-database.ts";

const due = (utc: string) => ({ kind: "instant", utc, time_zone: "UTC" });
const fired = (
  taskId: string,
  dueAt: string,
  at = "2026-11-21T13:00:00.000Z",
) => ({
  kind: "ReminderFired",
  entity_version: 1,
  occurred_at: at,
  task_id: taskId,
  due_at: dueAt,
  task_version: 1,
  title: "T",
});

it("counts open Tasks with an Instant due and no reminder fired for that Instant", () => {
  const { lease, profile, task, operation } = diagnosticDatabase();
  profile("work");
  task("t1", "work", { due_at: due("2026-11-21T12:00:00Z") });
  task("t2", "work", { due_at: due("2026-11-21T12:30:00Z") });
  task("t3", "work", { due_at: due("2099-01-01T00:00:00Z") });
  expect(readPendingReminders(lease)).toBe(3);
  operation(fired("t1", "2026-11-21T12:00:00.000Z"), {
    profile: "work",
    taskIds: ["t1"],
  });
  expect(readPendingReminders(lease)).toBe(2);
});

it("does not count a Task that is deleted, not open, or due by a date alone", () => {
  const { lease, profile, task } = diagnosticDatabase();
  profile("work");
  task("deleted", "work", {
    due_at: due("2026-11-21T12:00:00Z"),
    deleted_at: "2026-11-20T00:00:00.000Z",
  });
  task("done", "work", { due_at: due("2026-11-21T12:00:00Z"), status: "done" });
  task("snoozed", "work", {
    due_at: due("2026-11-21T12:00:00Z"),
    status: "snoozed",
  });
  task("dated", "work", { due_at: { kind: "date", date: "2026-11-21" } });
  task("none", "work");
  expect(readPendingReminders(lease)).toBe(0);
});

it("counts a Task again when only another due Instant, a rejected row or another Task was reminded", () => {
  const { lease, profile, task, operation } = diagnosticDatabase();
  profile("work");
  task("t1", "work", { due_at: due("2026-11-21T12:00:00Z") });
  operation(fired("t1", "2026-11-21T11:00:00.000Z"), {
    profile: "work",
    taskIds: ["t1"],
  });
  operation(fired("t1", "2026-11-21T12:00:00.000Z"), {
    profile: "work",
    taskIds: ["t1"],
    outcome: "rejected",
  });
  operation(fired("other", "2026-11-21T12:00:00.000Z"), {
    profile: "work",
    taskIds: ["other"],
  });
  expect(readPendingReminders(lease)).toBe(1);
});

it("reads a due Instant that carries a fraction by the key the reminder stored", () => {
  const { lease, profile, task, operation } = diagnosticDatabase();
  profile("work");
  task("t1", "work", { due_at: due("2026-11-21T12:00:00.5Z") });
  expect(readPendingReminders(lease)).toBe(1);
  operation(fired("t1", "2026-11-21T12:00:00.500Z"), {
    profile: "work",
    taskIds: ["t1"],
  });
  expect(readPendingReminders(lease)).toBe(0);
});

it("has no last reminder when none was fired", () => {
  const { lease, profile, operation } = diagnosticDatabase();
  profile("work");
  operation(
    { kind: "TaskCreated", occurred_at: "2026-11-21T12:00:00.000Z" },
    {
      profile: "work",
    },
  );
  expect(readLastReminderFired(lease)).toBeNull();
});

it("returns the newest committed ReminderFired with its own time and Profile", () => {
  const { lease, profile, operation } = diagnosticDatabase();
  profile("work");
  profile("home");
  operation(
    fired("a", "2026-11-21T10:00:00.000Z", "2026-11-21T10:00:01.000Z"),
    {
      profile: "work",
    },
  );
  const newest = operation(
    fired("b", "2026-11-21T11:00:00.000Z", "2026-11-21T11:00:01.000Z"),
    { profile: "home" },
  );
  operation(
    { kind: "TaskCreated", occurred_at: "2026-11-21T12:00:00.000Z" },
    {
      profile: "work",
    },
  );
  expect(readLastReminderFired(lease)).toEqual({
    seq: newest,
    profile: "home",
    time: "2026-11-21T11:00:01.000Z",
  });
});

it("ignores a rejected ReminderFired", () => {
  const { lease, profile, operation } = diagnosticDatabase();
  profile("work");
  const kept = operation(fired("a", "2026-11-21T10:00:00.000Z"), {
    profile: "work",
  });
  operation(fired("b", "2026-11-21T11:00:00.000Z"), {
    profile: "work",
    outcome: "rejected",
  });
  expect(readLastReminderFired(lease)?.seq).toBe(kept);
});

it("counts a redacted ReminderFired as the last one fired, and no other redaction", () => {
  const { lease, profile, operation } = diagnosticDatabase();
  profile("work");
  operation(fired("a", "2026-11-21T10:00:00.000Z"), { profile: "work" });
  const redacted = operation(
    {
      kind: "TaskHistoryRedacted",
      occurred_at: "2026-11-21T14:00:00.000Z",
      original_kind: "ReminderFired",
      attempted_kind: null,
      task_ids: ["a"],
    },
    { profile: "work" },
  );
  operation(
    {
      kind: "TaskHistoryRedacted",
      occurred_at: "2026-11-21T15:00:00.000Z",
      original_kind: "TaskEdited",
      attempted_kind: null,
      task_ids: ["a"],
    },
    { profile: "work" },
  );
  expect(readLastReminderFired(lease)).toEqual({
    seq: redacted,
    profile: "work",
    time: "2026-11-21T14:00:00.000Z",
  });
});

it("returns a null Profile for a row with none", () => {
  const { lease, operation } = diagnosticDatabase();
  const seq = operation(fired("a", "2026-11-21T10:00:00.000Z"), {});
  expect(readLastReminderFired(lease)).toEqual({
    seq,
    profile: null,
    time: "2026-11-21T13:00:00.000Z",
  });
});
