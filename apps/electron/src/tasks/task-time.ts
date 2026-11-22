import type { Task } from "@todo/contract";

type Time = NonNullable<Task["due_at"]>;
type Options = { zone?: string; now?: Date };

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const yearIn = (date: Date, timeZone: string) =>
  Number(
    new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone }).format(
      date,
    ),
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
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      day: "numeric",
      ...(yearIn(date, "UTC") === thisYear ? {} : { year: "numeric" }),
      timeZone: "UTC",
    }).format(date);
  }
  const date = new Date(value.utc);
  const text = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    ...(yearIn(date, value.time_zone) === thisYear ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    timeZone: value.time_zone,
  }).format(date);
  return value.time_zone === zone ? text : `${text} · ${value.time_zone}`;
}
