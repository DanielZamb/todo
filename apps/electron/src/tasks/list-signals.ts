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
  let clockNowDate: Date | undefined;
  const todayByZone = new Map<string, { day: string; noonMs: number }>();
  const todayForZone = (zone: string) => {
    let found = todayByZone.get(zone);
    if (found === undefined) {
      if (clockNowDate === undefined) {
        clockNowDate = new Date(snapshot.view_clock.now);
      }
      const day = dateInZoneFormatter(zone).format(clockNowDate);
      found = { day, noonMs: Date.parse(`${day}T12:00:00Z`) };
      todayByZone.set(zone, found);
    }
    return found;
  };
  const computeSignals = (task: Task) => {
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
      date: cachedRowDate(task, snapshot.view_clock, todayForZone),
      tags: task.tags.flatMap((id) => {
        const name = tags.get(id);
        return name === undefined ? [] : [name];
      }),
    };
  };
  // Key strictly by Task object reference (never task.id) so patched Tasks get fresh signals for the Writes rule.
  const cache = new WeakMap<Task, ReturnType<typeof computeSignals>>();
  return (task: Task) => {
    const cached = cache.get(task);
    if (cached !== undefined) return cached;
    const next = computeSignals(task);
    cache.set(task, next);
    return next;
  };
}

/** What a list row draws about its Task besides the Task itself. */
export type RowSignals = ReturnType<ReturnType<typeof listSignals>>;

// One formatter for each locale, shape of options and zone, made when first needed and kept. A row's date is read for every Task in
// the list each time the model is published, and building an `Intl` formatter costs far more than using one. The keys are locale x
// options x zone, never a Task: this file uses five shapes, and the zones are the Profile's and those of the Tasks' own instants, so
// the cache holds as many formatters as the list has distinct zones times five.
const formatters = new Map<string, Intl.DateTimeFormat>();
const cachedFormatter = (
  key: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
) => {
  let found = formatters.get(key);
  if (found === undefined) {
    found = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, found);
  }
  return found;
};

const dateInZoneFormatter = (zone: string) =>
  cachedFormatter(`en-CA:ymd:${zone}`, "en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
const weekdayFormatter = () =>
  cachedFormatter("en-US:weekday:UTC", "en-US", {
    weekday: "short",
    timeZone: "UTC",
  });
const monthDayFormatter = () =>
  cachedFormatter("en-US:md:UTC", "en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const monthDayYearFormatter = () =>
  cachedFormatter("en-US:mdy:UTC", "en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
const timeInZoneFormatter = (zone: string) =>
  cachedFormatter(`en-US:hm:${zone}`, "en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
  });

type CachedTaskDate = {
  readonly day: string;
  readonly now: string;
  readonly zone: string;
  readonly date: ReturnType<typeof computeRowDate>;
};

// Cache formatted row dates per immutable Task object reference and clock instant so
// single-Task mutations do not re-run Intl formatting for unchanged rows.
const taskDateCache = new WeakMap<Task, CachedTaskDate>();

function cachedRowDate(
  task: Task,
  clock: Clock | undefined,
  todayForZone: (zone: string) => { day: string; noonMs: number },
) {
  if (!(task.due_at ?? task.scheduled_at) || !clock) return undefined;
  const cached = taskDateCache.get(task);
  if (
    cached !== undefined &&
    cached.day === clock.day &&
    cached.now === clock.now &&
    cached.zone === clock.time_zone
  ) {
    return cached.date;
  }
  const date = computeRowDate(task, clock, todayForZone);
  taskDateCache.set(task, {
    day: clock.day,
    now: clock.now,
    zone: clock.time_zone,
    date,
  });
  return date;
}

function computeRowDate(
  task: Task,
  clock: Clock,
  todayForZone: (zone: string) => { day: string; noonMs: number },
) {
  const value = task.due_at ?? task.scheduled_at;
  if (!value) return undefined;
  const dateTime = value.kind === "date" ? value.date : value.utc;
  const zone = value.kind === "date" ? clock.time_zone : value.time_zone;
  const { day: today, noonMs: todayNoonMs } = todayForZone(zone);
  const day =
    value.kind === "date"
      ? value.date
      : dateInZoneFormatter(zone).format(new Date(dateTime));
  const dayNoonMs = Date.parse(`${day}T12:00:00Z`);
  const distance = (dayNoonMs - todayNoonMs) / 86_400_000;
  const relative =
    distance === 0
      ? "Today"
      : distance === 1
        ? "Tomorrow"
        : distance === -1
          ? "Yesterday"
          : (Math.abs(distance) < 7
              ? weekdayFormatter()
              : day.slice(0, 4) === today.slice(0, 4)
                ? monthDayFormatter()
                : monthDayYearFormatter()
            ).format(new Date(dayNoonMs));
  const time =
    value.kind === "instant"
      ? timeInZoneFormatter(zone).format(new Date(dateTime))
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
