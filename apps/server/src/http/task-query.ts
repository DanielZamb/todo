import { CalendarDate, Instant, TimeZoneId, taskDay } from "@todo/domain";
import { Schema } from "effect";

const day = Schema.decodeUnknownSync(CalendarDate);
const instant = Schema.decodeUnknownSync(Instant);
const timeZone = Schema.decodeUnknownSync(TimeZoneId);

export function taskFilterClock(
  now = new Date(),
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
) {
  const local = taskDay({
    kind: "instant",
    utc: instant(now.toISOString()),
    time_zone: timeZone(zone),
  });
  return { day: day(local) };
}
