import type { Task } from "@todo/contract";

const calendarDate = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

export function calendarLabel(date: string) {
  return calendarDate.format(new Date(date));
}

export function timeLabel(value: NonNullable<Task["due_at"]>) {
  if (value.kind === "date") return calendarLabel(value.date);
  const local = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: value.time_zone,
  }).format(new Date(value.utc));
  return `${local} · ${value.time_zone}`;
}

// The short form an overview option shows: "November 21" or "November 21, 10:00 AM".
export function briefTimeLabel(value: NonNullable<Task["due_at"]>) {
  if (value.kind === "date")
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(value.date));
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: value.time_zone,
  }).format(new Date(value.utc));
}
