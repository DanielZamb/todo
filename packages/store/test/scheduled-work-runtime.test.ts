import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_SCHEDULED_WORK_FIXTURE;

const nothing = { woken: 0, reminders: 0, rows: 0, writers: 0 };
const one = { woken: 0, reminders: 1, rows: 1, writers: 1 };
const scheduler = {
  actor: "scheduler",
  actor_kind: "scheduler",
  actor_label: null,
  outcome: "committed",
  reason: null,
};
const reopened = (
  task: string,
  occurred_at: string,
  versions: readonly [string, string],
) => ({
  ...scheduler,
  profile: "work",
  from_version: 1,
  to_version: 2,
  event: {
    kind: "TaskReopened",
    entity_version: 1,
    occurred_at,
    before: {
      id: task,
      status: "snoozed",
      version: 1,
      completed_at: null,
      updated_at: versions[0],
    },
    after: {
      id: task,
      status: "open",
      version: 2,
      completed_at: null,
      updated_at: versions[1],
    },
  },
});
const reminder = (
  profile: string,
  task: string,
  title: string,
  occurred_at: string,
  due_at: string,
  task_version: number,
) => ({
  ...scheduler,
  profile,
  from_version: null,
  to_version: null,
  event: {
    kind: "ReminderFired",
    entity_version: 1,
    occurred_at,
    task_id: task,
    due_at,
    task_version,
    title,
  },
});
const planted = "2026-11-21T09:00:00Z";
const first = "2026-11-21T12:00:00.000Z";

// The fixture moves its own clock, so nothing here sleeps. It runs under the
// section 5 profile with this test.
it.skipIf(!fixture)(
  "wakes a snoozed Task and reminds an open Task once, when its Instant is reached and not before",
  { timeout: 60_000 },
  () => {
    if (!fixture) throw new Error("Set TODO_SCHEDULED_WORK_FIXTURE");
    const scratch = createScratchDirectory("m67-scheduled-");
    try {
      const observed = spawnSync(fixture, [scratch.path], {
        cwd: scratch.path,
        env: {
          HOME: scratch.path,
          USERPROFILE: scratch.path,
          TMPDIR: scratch.path,
          PATH: process.env.PATH,
        },
        timeout: 50_000,
        encoding: "utf8",
      });
      expect(observed.error).toBeUndefined();
      expect(observed.status, observed.stderr).toBe(0);
      const result = JSON.parse(
        observed.stdout.trim().split("\n").at(-1) ?? "{}",
      );
      // A Store with nothing scheduled: nothing done, no row, no Writer.
      expect(result.empty).toEqual({ ...nothing, next: null });
      // The first pass wakes the two reached snoozed Tasks, in id order, then
      // reminds the open Tasks whose due is reached, in id order: the Task just
      // woken, the Task due in Kiritimati and the Task in the other Profile.
      // The Task already reminded in the other Profile, the done and deleted
      // Tasks, the date-only due and the scheduled-only Task get nothing. One
      // Writer transaction, five rows. The next work is the sub-millisecond due.
      expect(result.first).toEqual({
        woken: 2,
        reminders: 3,
        rows: 5,
        writers: 1,
        next: "2026-11-21T12:00:30.001Z",
      });
      expect(result.again).toEqual(nothing);
      // A due Instant is reached at its own millisecond: one past it when it
      // carries digits beyond the millisecond, exactly at it otherwise.
      expect(result.sub).toEqual({
        early: nothing,
        at: one,
        next: "2026-11-21T12:00:40.500Z",
      });
      expect(result.half).toEqual({
        early: nothing,
        at: one,
        next: "2026-11-21T12:00:50.000Z",
      });
      expect(result.exact).toEqual({
        early: nothing,
        at: one,
        next: "2026-11-21T13:00:00.000Z",
      });
      // A snoozed Task wakes at its scheduled millisecond.
      expect(result.sleeper).toEqual({
        early: nothing,
        at: { woken: 1, reminders: 0, rows: 1, writers: 1 },
        next: "2026-11-21T14:00:00.000Z",
      });
      // A due edited after its reminder is a new due: nothing now, and its own
      // reminder at the new Instant, with the edited Version. A due reached
      // while no pass ran is reminded at the next pass.
      expect(result.edited).toEqual({
        ...nothing,
        next: "2026-11-21T14:00:00.000Z",
      });
      expect(result.last).toEqual({
        woken: 0,
        reminders: 2,
        rows: 2,
        writers: 1,
        next: null,
      });
      // Exactly these rows, in this order, every one by the scheduler. The
      // first is the reminder the fixture planted for the moved Task.
      expect(result.ordered).toBe(true);
      expect(result.rows).toEqual([
        reminder(
          "other",
          "moved",
          "Task moved",
          "2026-11-21T10:00:00.000Z",
          "2026-11-21T10:00:00.000Z",
          1,
        ),
        reopened("both", first, [planted, first]),
        reopened("late", first, [planted, first]),
        reminder(
          "work",
          "both",
          "Task both",
          first,
          "2026-11-21T11:45:00.000Z",
          2,
        ),
        reminder(
          "work",
          "due",
          "Due today",
          first,
          "2026-11-20T10:05:00.000Z",
          1,
        ),
        reminder(
          "other",
          "elsewhere",
          "Elsewhere",
          first,
          "2026-11-21T10:30:00.000Z",
          1,
        ),
        reminder(
          "work",
          "sub",
          "Sub millisecond",
          "2026-11-21T12:00:30.001Z",
          "2026-11-21T12:00:30.0001Z",
          1,
        ),
        reminder(
          "work",
          "half",
          "Half second",
          "2026-11-21T12:00:40.500Z",
          "2026-11-21T12:00:40.500Z",
          1,
        ),
        reminder(
          "work",
          "exact",
          "Exact",
          "2026-11-21T12:00:50.000Z",
          "2026-11-21T12:00:50.000Z",
          1,
        ),
        reopened("sleeper", "2026-11-21T13:00:00.000Z", [
          planted,
          "2026-11-21T13:00:00.000Z",
        ]),
        reminder(
          "work",
          "ahead",
          "Ahead",
          "2026-11-21T15:00:00.000Z",
          "2026-11-21T14:00:00.000Z",
          1,
        ),
        reminder(
          "work",
          "due",
          "Due today",
          "2026-11-21T15:00:00.000Z",
          "2026-11-21T15:00:00.000Z",
          2,
        ),
      ]);
      // The Tasks the scheduler touched are open at Version 2; the date-only
      // snooze stays asleep; the closed and deleted Tasks stay as they were.
      expect(result.tasks).toEqual([
        { id: "both", status: "open", version: 2, deleted: 0 },
        { id: "closed", status: "done", version: 2, deleted: 0 },
        { id: "dated", status: "snoozed", version: 1, deleted: 0 },
        { id: "gone", status: "open", version: 2, deleted: 1 },
        { id: "late", status: "open", version: 2, deleted: 0 },
        { id: "sleeper", status: "open", version: 2, deleted: 0 },
      ]);
      // The Kiritimati witness: a Task Added with a due Instant already past
      // (2026-11-21T00:05:00+14:00[Pacific/Kiritimati] is 2026-11-20T10:05:00Z),
      // one pass at the next moment, and the next write one position later.
      // The reminder names the Add's own Task id, Version and due Instant.
      expect(result.witness.woken).toEqual({
        woken: 0,
        reminders: 1,
        rows: 1,
        writers: 1,
      });
      expect(result.witness.add).toMatchObject({ id: "due-today", version: 1 });
      expect(result.witness.due).toEqual({
        kind: "instant",
        utc: "2026-11-20T10:05:00Z",
        time_zone: "Pacific/Kiritimati",
      });
      expect(result.witness.positions).toEqual({
        addToReminder: 1,
        reminderToDelete: 1,
      });
      expect(result.witness.row).toEqual({
        ...scheduler,
        profile: "work",
        from_version: null,
        to_version: null,
        event: {
          kind: "ReminderFired",
          entity_version: 1,
          occurred_at: "2026-11-22T02:37:19.502Z",
          task_id: result.witness.add.id,
          due_at: "2026-11-20T10:05:00.000Z",
          task_version: result.witness.add.version,
          title: "Due today",
        },
      });
    } finally {
      scratch.remove();
    }
  },
);
