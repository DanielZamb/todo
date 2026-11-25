import type { Task } from "@todo/contract";

function isValidCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return false;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return (
    Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date
  );
}

const nativeDateTimeFormat = Intl.DateTimeFormat;
let cachedLocalTimeZone: string | undefined;
const wallFormats = new Map<string, Intl.DateTimeFormat>();
const validZones = new Set<string>();

function isValidTimeZone(zone: string): boolean {
  if (!/^[A-Za-z]/u.test(zone)) return false;
  if (Intl.DateTimeFormat === nativeDateTimeFormat && validZones.has(zone)) {
    return true;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    if (Intl.DateTimeFormat === nativeDateTimeFormat) validZones.add(zone);
    return true;
  } catch {
    return false;
  }
}

export type TaskTime = Task["due_at"];
export type DateFieldKey = "due_at" | "scheduled_at";
export type DatePreset = "today" | "tomorrow" | "next_week" | "clear";

export function localTimeZone(): string {
  if (Intl.DateTimeFormat !== nativeDateTimeFormat) {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  }
  cachedLocalTimeZone ??=
    new nativeDateTimeFormat().resolvedOptions().timeZone || "UTC";
  return cachedLocalTimeZone;
}

export function sameTaskTime(left: TaskTime, right: TaskTime): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (left.kind !== right.kind) return false;
  if (left.kind === "date" && right.kind === "date") {
    return left.date === right.date;
  }
  if (left.kind === "instant" && right.kind === "instant") {
    return left.utc === right.utc && left.time_zone === right.time_zone;
  }
  return false;
}

export function hasDirtyDates(
  draft:
    | {
        readonly base: Pick<Task, "due_at" | "scheduled_at">;
        readonly values: {
          readonly due_at?: TaskTime | undefined;
          readonly scheduled_at?: TaskTime | undefined;
        };
      }
    | undefined,
): boolean {
  if (!draft) return false;
  const due =
    draft.values.due_at !== undefined ? draft.values.due_at : draft.base.due_at;
  const scheduled =
    draft.values.scheduled_at !== undefined
      ? draft.values.scheduled_at
      : draft.base.scheduled_at;
  return (
    !sameTaskTime(due, draft.base.due_at) ||
    !sameTaskTime(scheduled, draft.base.scheduled_at)
  );
}

function wallFormatter(timeZone: string): Intl.DateTimeFormat {
  const options: Intl.DateTimeFormatOptions = {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  };
  if (Intl.DateTimeFormat !== nativeDateTimeFormat) {
    return new Intl.DateTimeFormat("en-US", options);
  }
  let format = wallFormats.get(timeZone);
  if (!format) {
    format = new nativeDateTimeFormat("en-US", options);
    wallFormats.set(timeZone, format);
  }
  return format;
}

function zonedWallParts(utc: string, timeZone: string) {
  const parts = new Map(
    wallFormatter(timeZone)
      .formatToParts(new Date(utc))
      .map((part) => [part.type, part.value]),
  );
  const date = `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
  const rawHour = parts.get("hour") ?? "00";
  const hour = rawHour === "24" ? "00" : rawHour;
  const minute = parts.get("minute") ?? "00";
  return {
    date,
    time: `${hour}:${minute}`,
    second: parts.get("second") ?? "00",
  };
}

export function dateInputValue(value: TaskTime): string {
  if (value === null) return "";
  if (value.kind === "date") return value.date;
  return zonedWallParts(value.utc, value.time_zone).date;
}

export function timeInputValue(value: TaskTime): string {
  if (value === null || value.kind === "date") return "";
  return zonedWallParts(value.utc, value.time_zone).time;
}

function zonedWallClockToUtc(
  dateStr: string,
  timeStr: string,
  zone: string,
): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  const targetMs = Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1, hh ?? 0, mm ?? 0, 0);
  let guess = targetMs;
  for (let i = 0; i < 4; i++) {
    const wall = zonedWallParts(new Date(guess).toISOString(), zone);
    const [wy, wm, wd] = wall.date.split("-").map(Number);
    const [wh, wmin] = wall.time.split(":").map(Number);
    const wallMs = Date.UTC(
      wy ?? 0,
      (wm ?? 1) - 1,
      wd ?? 1,
      wh ?? 0,
      wmin ?? 0,
      Number(wall.second),
    );
    const diff = targetMs - wallMs;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess).toISOString().replace(".000Z", "Z");
}

export function dateTimeFromInputs(
  dateStr: string,
  timeStr: string,
  zone: string,
): TaskTime | "invalid" {
  const trimmedDate = dateStr.trim();
  const trimmedTime = timeStr.trim();
  if (trimmedDate === "") return null;
  if (!isValidCalendarDate(trimmedDate)) return "invalid";
  if (trimmedTime === "") {
    return { kind: "date", date: trimmedDate } as NonNullable<TaskTime>;
  }
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(trimmedTime)) return "invalid";
  const effectiveZone = isValidTimeZone(zone) ? zone : "UTC";
  const utc = zonedWallClockToUtc(trimmedDate, trimmedTime, effectiveZone);
  return {
    kind: "instant",
    utc,
    time_zone: effectiveZone,
  } as NonNullable<TaskTime>;
}

export function addCalendarDays(dateStr: string, days: number): string {
  const baseMs = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) return dateStr;
  return new Date(baseMs + days * 86_400_000).toISOString().slice(0, 10);
}

export function applyDatePreset(preset: DatePreset, today: string): TaskTime {
  switch (preset) {
    case "clear":
      return null;
    case "today":
      return { kind: "date", date: today } as NonNullable<TaskTime>;
    case "tomorrow":
      return {
        kind: "date",
        date: addCalendarDays(today, 1),
      } as NonNullable<TaskTime>;
    case "next_week":
      return {
        kind: "date",
        date: addCalendarDays(today, 7),
      } as NonNullable<TaskTime>;
  }
}
