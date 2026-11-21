import { CommittedOperation } from "@todo/domain/history";
import { Schema } from "effect";

export const SnapshotGeneration = Schema.Struct({
  generation: Schema.String,
  seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export const OperationEvent = Schema.Struct({
  id: Schema.String,
  event: Schema.Literal("operation"),
  data: Schema.fromJsonString(CommittedOperation).pipe(
    Schema.annotateEncoded({
      contentSchema: Schema.decodeUnknownSync(Schema.Json)(
        Schema.toJsonSchemaDocument(CommittedOperation, {
          referencePolicy: () => undefined,
        }).schema,
      ),
    }),
  ),
});
export const ReadyEvent = Schema.Struct({
  event: Schema.Literal("ready"),
  data: Schema.fromJsonString(Schema.Null),
});
export const ReloadEvent = Schema.Struct({
  event: Schema.Literal("reload"),
  data: Schema.fromJsonString(SnapshotGeneration),
});
export const ChangeEvent = Schema.Union([
  OperationEvent,
  ReadyEvent,
  ReloadEvent,
]);
export type ChangeEvent = typeof ChangeEvent.Type;
