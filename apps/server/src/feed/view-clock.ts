import { ViewClock } from "@todo/contract";
import { Instant, TimeZoneId, taskDay } from "@todo/domain";
import { Schema } from "effect";

const decodeClock = Schema.decodeUnknownSync(ViewClock);
const instant = Schema.decodeUnknownSync(Instant);
const timeZone = Schema.decodeUnknownSync(TimeZoneId);

export function viewClock(
  now = new Date(),
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): ViewClock {
  const time = instant(now.toISOString());
  const time_zone = timeZone(zone);
  return decodeClock({
    now: time,
    time_zone,
    day: taskDay({ kind: "instant", utc: time, time_zone }),
  });
}
