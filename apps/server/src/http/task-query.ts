import type { TaskFilters } from "@todo/contract";
import {
  CalendarDate,
  EstimateFilterMinutes,
  type FilterDay,
  FilterEnergy,
  Instant,
  type TaskListRequest,
  type TaskPredicate,
  TimeZoneId,
  taskDay,
} from "@todo/domain";
import { Schema } from "effect";

const day = Schema.decodeUnknownSync(CalendarDate);
const energy = Schema.decodeUnknownSync(FilterEnergy);
const minutes = Schema.decodeUnknownSync(EstimateFilterMinutes);

function dateFilter(value: string): FilterDay {
  return value === "none"
    ? { kind: "missing" }
    : { kind: "date", day: day(value) };
}

export function listRequest(query: TaskFilters): TaskListRequest {
  const filter: TaskPredicate[] = [];
  if (query.ready) filter.push({ kind: "Ready" });
  if (query.blocked) filter.push({ kind: "Blocked" });
  if (query.prefix !== undefined)
    filter.push({ kind: "IdPrefix", prefix: query.prefix });
  if (query.project !== undefined)
    filter.push({ kind: "ProjectName", name: query.project });
  if (query.tag !== undefined)
    filter.push({ kind: "TagName", name: query.tag });
  if (query.status !== undefined)
    filter.push({ kind: "Status", status: query.status });
  if (query.priority !== undefined)
    filter.push({ kind: "Priority", priority: query.priority });
  if (query.due !== undefined)
    filter.push({ kind: "Due", day: dateFilter(query.due) });
  if (query.scheduled !== undefined)
    filter.push({ kind: "Scheduled", day: dateFilter(query.scheduled) });
  if (query.attachment !== undefined)
    filter.push({ kind: "Attachment", substring: query.attachment });
  if (query.energy !== undefined)
    filter.push({
      kind: "Energy",
      number:
        query.energy === "none"
          ? { kind: "missing" }
          : { kind: "equal", value: energy(Number(query.energy)) },
    });
  if (query.estimate !== undefined)
    filter.push({
      kind: "Estimate",
      number:
        query.estimate === "none"
          ? { kind: "missing" }
          : { kind: "equal", value: minutes(query.estimate) },
    });
  return {
    order: query.order ?? "id",
    filter: { kind: "And", predicates: filter },
    ...(query.text === undefined ? {} : { text: query.text }),
  };
}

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
