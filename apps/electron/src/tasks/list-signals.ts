import type { ProfileSnapshot } from "@todo/client-core";
import type { Task } from "./commands.ts";

const shortDay = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const eyebrowDay = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

type Clock = ProfileSnapshot["view_clock"];
type Urgency = "overdue" | "today";

export function viewDate(day: Clock["day"]) {
  return eyebrowDay.format(new Date(day));
}

export function isClosed(task: Pick<Task, "status">) {
  return task.status === "done" || task.status === "cancelled";
}

export function listSignals(snapshot: ProfileSnapshot) {
  const projects = new Map(
    snapshot.catalog.projects.map(({ id, name }) => [id, name]),
  );
  const tags = new Map(snapshot.catalog.tags.map(({ id, name }) => [id, name]));
  const dependents = new Map<Task["id"], number>();
  for (const { blocker_id, dependent_id } of snapshot.dependencies.values()) {
    const dependent = snapshot.tasks.get(dependent_id);
    if (dependent && !isClosed(dependent)) {
      dependents.set(blocker_id, (dependents.get(blocker_id) ?? 0) + 1);
    }
  }
  const overdue = new Set(snapshot.catalog.views.overdue[0].task_ids);
  const dueToday = new Set(snapshot.catalog.views.today[1].task_ids);
  return (task: Task) => {
    const closed = isClosed(task);
    const urgency: Urgency | undefined = closed
      ? undefined
      : overdue.has(task.id)
        ? "overdue"
        : dueToday.has(task.id)
          ? "today"
          : undefined;
    const blocked = closed
      ? 0
      : (snapshot.graph.get(task.id)?.open_blocker_count ?? 0);
    const unblocks = closed ? 0 : (dependents.get(task.id) ?? 0);
    return {
      closed,
      urgency,
      blocked,
      unblocks,
      project:
        task.project_id === null ? undefined : projects.get(task.project_id),
      tags: task.tags.flatMap((id) => {
        const name = tags.get(id);
        return name === undefined ? [] : [name];
      }),
    };
  };
}

export function rowDate(task: Task, urgency: Urgency | undefined) {
  const value = task.due_at ?? task.scheduled_at;
  if (!value) return undefined;
  const dateTime = value.kind === "date" ? value.date : value.utc;
  const date = new Date(dateTime);
  const formatted =
    value.kind === "date"
      ? shortDay.format(date)
      : new Intl.DateTimeFormat("en-US", {
          hour: "numeric",
          minute: "2-digit",
          timeZone: value.time_zone,
        }).format(date);
  const kind = task.due_at ? "Due" : "Scheduled";
  const absolute =
    value.kind === "date" ? formatted : `${formatted} ${value.time_zone}`;
  return {
    dateTime,
    text:
      urgency === "today"
        ? "Due today"
        : urgency === "overdue"
          ? `Overdue · ${formatted}`
          : task.due_at
            ? `Due ${formatted}`
            : formatted,
    description: `${kind} ${absolute}`,
  };
}
