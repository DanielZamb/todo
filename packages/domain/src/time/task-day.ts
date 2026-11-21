import { DateTime, Schema } from "effect";
import { CalendarDate, type TaskTime } from "../entities/time.ts";

export type TaskDay = CalendarDate | "before_min" | "after_max" | null;

const calendarDate = Schema.decodeUnknownSync(CalendarDate);

/** Use the zone stored with the instant. Expanded years stay outside the wire calendar. */
export function taskDay(time: TaskTime | null): TaskDay {
  if (time === null) return null;
  if (time.kind === "date") return time.date;
  const local = DateTime.formatIsoDate(
    DateTime.makeZonedUnsafe(time.utc, { timeZone: time.time_zone }),
  );
  if (local.startsWith("-")) return "before_min";
  if (local.startsWith("+")) return "after_max";
  return calendarDate(local);
}

/** Compare with the Planning day, which can fall outside the wire calendar. */
export function compareTaskDay(
  date: TaskDay,
  day: Exclude<TaskDay, null>,
): -1 | 0 | 1 | null {
  if (date === null) return null;
  if (date === day) return 0;
  if (date === "before_min" || day === "after_max") return -1;
  if (date === "after_max" || day === "before_min") return 1;
  return date < day ? -1 : 1;
}
