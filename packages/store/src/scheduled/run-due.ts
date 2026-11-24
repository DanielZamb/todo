import type { Instant } from "@todo/domain";
import type { ReminderFired } from "@todo/domain/history";
import { applyTaskCommand } from "../append/append.ts";
import { appendObservations } from "../append/observations.ts";
import { schedulerActor } from "../authority/actor.ts";
import { instant } from "../authority/model.ts";
import { generationOf } from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import { receiptKey } from "./deadline.ts";
import { type Candidate, dueReminders, dueWakes } from "./due.ts";

/** What one pass did: Tasks woken from a snooze, and reminders recorded. */
export interface DueWork {
  readonly woken: number;
  readonly reminders: number;
}

// A poll once a second is not an observation of the store.
const quiet = () => undefined;

// The scheduler wakes a Task as the Owner's Reopen would, by the same write
// path: nothing rechecks it differently, and it takes the next Version. A
// snoozed Task is never refused by the graph rules (it is unresolved before
// and after), so a refusal here is a fault, and it undoes the whole pass.
function wake(writer: WriteLease, task: Candidate, occurredAt: Instant) {
  const result = applyTaskCommand(writer, {
    actor: schedulerActor,
    activeProfile: task.profile_id,
    profile: task.profile_id,
    generation: generationOf(writer),
    occurredAt,
    command: {
      kind: "TransitionTask",
      id: task.id,
      expectedVersion: task.version,
      action: "reopen",
    },
    spans: appendObservations(undefined),
    includePosition: false,
  });
  if (result.kind !== "applied") throw new Error("Snooze wake-up was rejected");
}

// A reminder changes no Task: it is one Operation log row with no Versions,
// like the cleanup's AuthChanged row, so it is not a Task write.
function remind(writer: WriteLease, task: Candidate, occurredAt: Instant) {
  const event: typeof ReminderFired.Type = {
    kind: "ReminderFired",
    entity_version: 1,
    occurred_at: occurredAt,
    task_id: task.id,
    due_at: receiptKey(task.at),
    task_version: task.version,
    title: task.title,
  };
  writer.run(
    `INSERT INTO op_log(actor, actor_kind, actor_label, profile, entity_version, event, outcome)
     VALUES (?, ?, ?, ?, 1, ?, 'committed')`,
    schedulerActor.id,
    schedulerActor.kind,
    null,
    task.profile_id,
    JSON.stringify(event),
  );
}

/**
 * One pass of scheduled work at `now`. Every snoozed Task whose scheduled
 * Instant has been reached is reopened (a Reopen by the scheduler), then every
 * open Task whose due Instant has been reached, and that was not reminded of
 * that Instant, gets one ReminderFired row. The reminders are chosen after the
 * wakes, so a Task woken in this pass whose due has also passed is reminded
 * with the Version the wake gave it. A pass with nothing due writes nothing and
 * takes no Writer; otherwise both steps are one Writer transaction. Candidate
 * 15 `scheduled-work.ts` `runDue`.
 */
export function runDueWork(store: Store, now: () => number): DueWork {
  const time = now();
  const none = store.readCut(
    (reader) =>
      dueWakes(reader, time).length === 0 &&
      dueReminders(reader, time).length === 0,
    quiet,
  ).value;
  if (none) return { woken: 0, reminders: 0 };
  const occurredAt = instant(time);
  return withWriter(store, (writer) => {
    const woken = dueWakes(writer, time);
    for (const task of woken) wake(writer, task, occurredAt);
    const reminders = dueReminders(writer, time);
    for (const task of reminders) remind(writer, task, occurredAt);
    return { woken: woken.length, reminders: reminders.length };
  });
}
