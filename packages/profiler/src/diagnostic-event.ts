import { Option, Schema } from "effect";
import { DiagnosticStage, SpanSample } from "./span.ts";
import {
  DiagnosticActionId,
  DiagnosticCapability,
  DiagnosticCommitReceipt,
  DiagnosticCount,
  DiagnosticEnvelope,
  DiagnosticFrameId,
  DiagnosticMetric,
  DiagnosticOutcome,
  DiagnosticReason,
  DiagnosticRefreshId,
  DiagnosticRequestId,
  DiagnosticRouteOperation,
  DiagnosticStreamId,
  RenderStage,
} from "./vocabulary.ts";

const trigger = Schema.Literals([
  "startup",
  "profileSwitch",
  "viewChange",
  "filterChange",
  "search",
  "ownWrite",
  "streamOperation",
  "streamReady",
  "reconnect",
  "manual",
  "dayChange",
  "clockChange",
  "wake",
  "activation",
  "unknown",
]);
const action = { action_id: DiagnosticActionId };
const duration = { duration_ms: DiagnosticMetric };
const request = { request_id: DiagnosticRequestId };
const refresh = { refresh_id: DiagnosticRefreshId };
const generation = { generation: DiagnosticCount };
const stream = { stream_id: DiagnosticStreamId };
const event = <const Fields extends Schema.Struct.Fields>(fields: Fields) => {
  const merged: Omit<typeof DiagnosticEnvelope.fields, keyof Fields> & Fields =
    {
      ...DiagnosticEnvelope.fields,
      ...fields,
    };
  return Schema.Struct(merged);
};
const spanFinished = <const Fields extends Schema.Struct.Fields>(
  sample: Schema.Struct<Fields>,
) => event({ ...sample.fields, name: Schema.Literal("span.finished") });

const payloads = [
  event({ name: Schema.Literal("ui.input.observed"), ...action }),
  event({ name: Schema.Literal("ui.action.started"), ...action }),
  event({
    name: Schema.Literal("ui.result.committed"),
    ...action,
    ...duration,
    outcome: DiagnosticOutcome,
    render_stage: RenderStage,
    correct: Schema.Boolean,
  }),
  event({
    name: Schema.Literal("ui.action.ended"),
    ...action,
    ...duration,
    outcome: DiagnosticOutcome,
  }),
  event({
    name: Schema.Literal("model.published"),
    ...generation,
    visible_rows: DiagnosticCount,
    total_rows: DiagnosticCount,
  }),
  event({
    name: Schema.Literal("ui.layout.finished"),
    ...generation,
    ...duration,
  }),
  event({
    name: Schema.Literal("ui.layout.committed"),
    ...generation,
    ...duration,
  }),
  event({
    name: Schema.Literal("ui.selection.committed"),
    ...action,
    ...generation,
  }),
  event({
    name: Schema.Literal("ui.inspector.committed"),
    ...action,
    ...generation,
  }),
  event({
    name: Schema.Literal("ui.stall"),
    ...duration,
    expected_cadence_ms: DiagnosticMetric,
  }),
  event({
    name: Schema.Literal("refresh.started"),
    ...refresh,
    trigger,
  }),
  event({
    name: Schema.Literal("refresh.finished"),
    ...refresh,
    ...duration,
    outcome: DiagnosticOutcome,
    request_count: DiagnosticCount,
  }),
  event({
    name: Schema.Literal("request.started"),
    ...request,
    method: Schema.Literals([
      "GET",
      "POST",
      "PATCH",
      "DELETE",
      "PUT",
      "HEAD",
      "OPTIONS",
    ]),
    operation: DiagnosticRouteOperation,
  }),
  event({
    name: Schema.Literal("request.headers"),
    ...request,
    ...duration,
    status: DiagnosticCount,
  }),
  event({
    name: Schema.Literal("request.finished"),
    ...request,
    ...duration,
    outcome: DiagnosticOutcome,
  }),
  event({
    name: Schema.Literal("decode.finished"),
    ...request,
    ...duration,
  }),
  event({
    name: Schema.Literal("server.handled"),
    ...request,
    ...duration,
    status: DiagnosticCount,
  }),
  event({ name: Schema.Literal("stream.connected"), ...stream }),
  event({
    name: Schema.Literal("stream.dropped"),
    ...stream,
    reason: DiagnosticReason,
  }),
  event({
    name: Schema.Literal("stream.delivery"),
    ...stream,
    frame_id: DiagnosticFrameId,
    commit_receipt: DiagnosticCommitReceipt,
    stage: Schema.Literals(["commit_seen", "transport_handoff"]),
    bytes: Schema.NullOr(DiagnosticCount),
  }),
  event({
    name: Schema.Literal("span.started"),
    stage: DiagnosticStage,
  }),
  spanFinished(SpanSample.members[0]),
  spanFinished(SpanSample.members[1]),
  spanFinished(SpanSample.members[2]),
  spanFinished(SpanSample.members[3]),
  event({
    name: Schema.Literal("resources.sampled"),
    capability: DiagnosticCapability,
    reason: DiagnosticReason,
    descriptors: Schema.optionalKey(DiagnosticCount),
    sockets: Schema.optionalKey(DiagnosticCount),
    soft_limit: Schema.optionalKey(DiagnosticCount),
    hard_limit: Schema.optionalKey(DiagnosticCount),
    sample_ms: Schema.optionalKey(DiagnosticMetric),
  }),
  event({
    name: Schema.Literal("availability.changed"),
    loading: Schema.Boolean,
    busy: Schema.Boolean,
    data_ready: Schema.Boolean,
    write_allowed: Schema.Boolean,
    reason: DiagnosticReason,
  }),
  event({
    name: Schema.Literal("recording.loss"),
    lost_starts: DiagnosticCount,
    dropped_events: DiagnosticCount,
  }),
  event({
    name: Schema.Literal("process.terminated"),
    reason: Schema.Literals(["clean", "crashed", "unknown"]),
  }),
] as const;
export const DiagnosticEvent = Schema.Union(payloads);
export type DiagnosticEvent = typeof DiagnosticEvent.Type;
export type DiagnosticEventOf<Name extends DiagnosticEvent["name"]> = Extract<
  DiagnosticEvent,
  { readonly name: Name }
>;
export const makeDiagnosticEvent = (value: DiagnosticEvent): DiagnosticEvent =>
  Schema.decodeUnknownSync(DiagnosticEvent, { onExcessProperty: "error" })(
    value,
  );
export const UnknownDiagnosticRecord = Schema.Struct({
  kind: Schema.Literal("unknown"),
  reason: Schema.Literals([
    "unknown_event",
    "unknown_version",
    "invalid_record",
  ]),
});
const header = Schema.Struct({
  schema_version: Schema.Number,
  name: Schema.String,
});
export function decodeDiagnosticEvent(
  input: unknown,
):
  | { readonly kind: "known"; readonly event: DiagnosticEvent }
  | typeof UnknownDiagnosticRecord.Type {
  const decoded = Schema.decodeUnknownOption(DiagnosticEvent, {
    onExcessProperty: "error",
  })(input);
  if (Option.isSome(decoded)) return { kind: "known", event: decoded.value };
  const identity = Schema.decodeUnknownOption(header)(input);
  const reason =
    Option.isSome(identity) && identity.value.schema_version !== 1
      ? "unknown_version"
      : Option.isSome(identity) &&
          !payloads.some((x) => x.fields.name.literal === identity.value.name)
        ? "unknown_event"
        : "invalid_record";
  return { kind: "unknown", reason };
}
