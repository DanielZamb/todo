import { CommittedOperation } from "@todo/domain/history";
import { Schema } from "effect";
import { sseData } from "../http/sse-data.ts";

export const SnapshotGeneration = Schema.Struct({
  generation: Schema.String,
  seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export const OperationEvent = Schema.Struct({
  id: Schema.String,
  event: Schema.Literal("operation"),
  data: sseData(CommittedOperation),
});
export const ReadyEvent = Schema.Struct({
  event: Schema.Literal("ready"),
  data: sseData(Schema.Null),
});
export const ReloadEvent = Schema.Struct({
  event: Schema.Literal("reload"),
  data: sseData(SnapshotGeneration),
});
export const ChangeEvent = Schema.Union([
  OperationEvent,
  ReadyEvent,
  ReloadEvent,
]);
export type ChangeEvent = typeof ChangeEvent.Type;
