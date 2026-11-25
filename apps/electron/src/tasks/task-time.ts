import type { Task } from "@todo/contract";

type Time = NonNullable<Task["due_at"]>;
type Options = { zone?: string; now?: Date };

const nativeDateTimeFormat = Intl.DateTimeFormat;
let cachedLocalZone: string | undefined;
let cachedTodayFormat: Intl.DateTimeFormat | undefined;
const yearFormats = new Map<string, Intl.DateTimeFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();
const instantFormats = new Map<string, Intl.DateTimeFormat>();

const cachedFormat = (
  cache: Map<string, Intl.DateTimeFormat>,
  key: string,
  options: Intl.DateTimeFormatOptions,
) => {
  if (Intl.DateTimeFormat !== nativeDateTimeFormat) {
    return new Intl.DateTimeFormat("en-US", options);
  }
  let format = cache.get(key);
  if (!format) {
    format = new nativeDateTimeFormat("en-US", options);
    cache.set(key, format);
  }
  return format;
};

const localZone = () => {
  if (Intl.DateTimeFormat !== nativeDateTimeFormat) {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  cachedLocalZone ??= new nativeDateTimeFormat().resolvedOptions().timeZone;
  return cachedLocalZone;
};

/** Returns the local calendar date (`YYYY-MM-DD`) using a cached `en-CA` formatter. */
export function localToday(now = new Date()): string {
  if (Intl.DateTimeFormat !== nativeDateTimeFormat) {
    return new Intl.DateTimeFormat("en-CA").format(now);
  }
  cachedTodayFormat ??= new nativeDateTimeFormat("en-CA");
  return cachedTodayFormat.format(now);
}

const yearIn = (date: Date, timeZone: string) =>
  Number(
    cachedFormat(yearFormats, timeZone, {
      year: "numeric",
      timeZone,
    }).format(date),
  );

// Candidate 16's timeText (model.ts 11-30): month and day, the time when there
// is one, and the zone only when it is not the local zone. It never shows a
// year; this adds one when the date is not in the current year, so a due date
// next year is not read as this year's.
export function timeLabel(
  value: Time,
  { zone = localZone(), now = new Date() }: Options = {},
) {
  const thisYear = yearIn(now, zone);
  if (value.kind === "date") {
    const date = new Date(`${value.date}T12:00:00Z`);
    const sameYear = yearIn(date, "UTC") === thisYear;
    return cachedFormat(dateFormats, sameYear ? "short" : "full", {
      month: "long",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
      timeZone: "UTC",
    }).format(date);
  }
  const date = new Date(value.utc);
  const sameYear = yearIn(date, value.time_zone) === thisYear;
  const key = `${value.time_zone}:${sameYear ? "s" : "f"}`;
  const text = cachedFormat(instantFormats, key, {
    month: "long",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    timeZone: value.time_zone,
  }).format(date);
  return value.time_zone === zone ? text : `${text} · ${value.time_zone}`;
}
