import { Schema, Struct } from "effect";
import { Version } from "../entities/ids.ts";
import { OccurrenceOrigin, Task } from "../entities/task.ts";

export const HistoricalTask = Schema.Struct({
  ...Struct.omit(Task.fields, ["version"]),
  entity_version: Schema.Literal(1),
  row_version: Version,
}).annotate({ identifier: "HistoricalTask" });
export type HistoricalTask = typeof HistoricalTask.Type;

export function liveTask({
  entity_version: _,
  row_version: version,
  ...task
}: HistoricalTask): typeof Task.Type {
  return { ...task, version };
}

export const HistoricalOccurrence = Schema.Struct({
  ...HistoricalTask.fields,
  occurrence: OccurrenceOrigin,
});
