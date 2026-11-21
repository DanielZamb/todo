import { exitStatus } from "@todo/contract";
import { Instant, TimeZoneId, taskDay } from "@todo/domain";
import { Schema } from "effect";

const instant = Schema.decodeUnknownSync(Instant);
const parseZone = Schema.decodeUnknownOption(TimeZoneId);
const systemZone = () => {
  const zone = parseZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  return zone._tag === "Some"
    ? zone.value
    : Schema.decodeUnknownSync(TimeZoneId)("UTC");
};

export function filterUsage(message: string) {
  return {
    ...exitStatus(2),
    generated_at: new Date().toISOString(),
    code: "invalid_args",
    message,
  } as const;
}

export function planningClock(query: {
  readonly now?: Instant;
  readonly time_zone?: string;
}) {
  const supplied = query.time_zone;
  const zone =
    supplied === undefined
      ? { _tag: "Some" as const, value: systemZone() }
      : parseZone(supplied);
  if (zone._tag === "None")
    return {
      ok: false,
      error: filterUsage(
        `Unknown time zone ${JSON.stringify(supplied)}; send an IANA name such as America/Bogota.`,
      ),
    } as const;
  const now = query.now ?? instant(new Date().toISOString());
  const day = taskDay({ kind: "instant", utc: now, time_zone: zone.value });
  if (day === null) throw new Error("A Planning clock has an instant");
  return { ok: true, now, day } as const;
}
