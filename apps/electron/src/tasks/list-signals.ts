import type { ProfileSnapshot } from "@todo/client-core";
import type { Task } from "./commands.ts";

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
      date: rowDate(task, snapshot.view_clock),
      tags: task.tags.flatMap((id) => {
        const name = tags.get(id);
        return name === undefined ? [] : [name];
      }),
    };
  };
}

function rowDate(task: Task, clock: Clock) {
  const value = task.due_at ?? task.scheduled_at;
  if (!value) return undefined;
  const dateTime = value.kind === "date" ? value.date : value.utc;
  const zone = value.kind === "date" ? clock.time_zone : value.time_zone;
  const dateInZone = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const day =
    value.kind === "date" ? value.date : dateInZone.format(new Date(dateTime));
  const today = dateInZone.format(new Date(clock.now));
  const date = new Date(`${day}T12:00:00Z`);
  const distance =
    (date.getTime() - Date.parse(`${today}T12:00:00Z`)) / 86_400_000;
  const relative =
    distance === 0
      ? "Today"
      : distance === 1
        ? "Tomorrow"
        : distance === -1
          ? "Yesterday"
          : date.toLocaleDateString(
              "en-US",
              Math.abs(distance) < 7
                ? { weekday: "short", timeZone: "UTC" }
                : {
                    month: "short",
                    day: "numeric",
                    timeZone: "UTC",
                    ...(day.slice(0, 4) !== today.slice(0, 4) && {
                      year: "numeric",
                    }),
                  },
            );
  const time =
    value.kind === "instant"
      ? new Date(dateTime).toLocaleTimeString("en-US", {
          timeZone: zone,
          hour: "numeric",
          minute: "2-digit",
        })
      : undefined;
  const text =
    time === undefined
      ? relative
      : `${relative} ${time}${zone === clock.time_zone ? "" : ` · ${zone}`}`;
  const kind = task.due_at ? "Due" : "Scheduled";
  return {
    dateTime,
    text: task.due_at ? `Due ${text}` : text,
    description: `${kind} ${day}${time === undefined ? "" : ` · ${time} ${zone}`}`,
  };
}
