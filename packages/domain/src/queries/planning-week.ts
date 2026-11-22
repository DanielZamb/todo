import { Schema } from "effect";
import { CalendarDate } from "../entities/time.ts";

export function endOfPlanningWeek(day: CalendarDate) {
  const end = new Date(day);
  end.setUTCDate(end.getUTCDate() + 6);
  const date = end.toISOString().split("T")[0];
  return Schema.is(CalendarDate)(date) ? date : "after_max";
}
