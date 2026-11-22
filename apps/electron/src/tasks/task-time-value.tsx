import type { Task } from "@todo/contract";

const calendarDate = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

export function TaskTimeValue({ value }: { value: Task["due_at"] }) {
  if (!value) return "—";
  if (value.kind === "date")
    return (
      <time dateTime={value.date}>
        {calendarDate.format(new Date(value.date))}
      </time>
    );

  const local = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: value.time_zone,
  }).format(new Date(value.utc));
  return (
    <time dateTime={value.utc}>
      {local} · {value.time_zone}
    </time>
  );
}
