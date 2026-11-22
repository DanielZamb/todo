import type { Task } from "@todo/contract";
import { timeLabel } from "./task-time.ts";

// One time value for the Details row and the Series dialog, formatted by
// candidate 16's timeText (task-time.ts).
export function TaskTimeValue({ value }: { value: Task["due_at"] }) {
  if (!value) return "—";
  return (
    <time dateTime={value.kind === "date" ? value.date : value.utc}>
      {timeLabel(value)}
    </time>
  );
}
