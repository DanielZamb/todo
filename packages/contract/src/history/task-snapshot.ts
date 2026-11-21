import { OccurrenceOrigin, Task, Version } from "@todo/domain";
import { Schema, Struct } from "effect";

export const HistoricalTask = Schema.Struct({
  ...Struct.omit(Task.fields, ["version"]),
  entity_version: Schema.Literal(1),
  row_version: Version,
}).annotate({ identifier: "HistoricalTask" });
export type HistoricalTask = typeof HistoricalTask.Type;

export const HistoricalOccurrence = Schema.Struct({
  ...HistoricalTask.fields,
  occurrence: OccurrenceOrigin,
});
