import { Schema } from "effect";
import { InteractionCategory } from "./interaction-categories.ts";

export const DiagnosticMetric = Schema.Finite.check(
  Schema.isGreaterThanOrEqualTo(0),
);
export const DiagnosticCount = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
);
const uuid = Schema.String.check(
  Schema.isPattern(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu,
  ),
);
export const DiagnosticRunId = uuid.pipe(Schema.brand("DiagnosticRunId"));
export const DiagnosticActionId = uuid.pipe(Schema.brand("DiagnosticActionId"));
export const DiagnosticTraceId = uuid.pipe(Schema.brand("DiagnosticTraceId"));
export const DiagnosticSpanId = uuid.pipe(Schema.brand("DiagnosticSpanId"));
export const DiagnosticRequestId = uuid.pipe(
  Schema.brand("DiagnosticRequestId"),
);
export const DiagnosticRefreshId = uuid.pipe(
  Schema.brand("DiagnosticRefreshId"),
);
export const DiagnosticStreamId = uuid.pipe(Schema.brand("DiagnosticStreamId"));
export const DiagnosticFrameId = uuid.pipe(Schema.brand("DiagnosticFrameId"));
export const DiagnosticCommitReceipt = uuid.pipe(
  Schema.brand("DiagnosticCommitReceipt"),
);
export const DiagnosticProcessRole = Schema.Literals([
  "server",
  "cli",
  "scheduler",
  "electron.main",
  "electron.renderer",
  "macos",
  "unknown",
]);
export const DiagnosticOutcome = Schema.Literals([
  "completed",
  "pending",
  "superseded",
  "refused",
  "conflicted",
  "failed",
  "cancelled",
  "unavailable",
  "crashed",
  "timed_out",
  "lost",
]);
export const RenderStage = Schema.Literals([
  "input_echo",
  "model_published",
  "layout_complete",
  "paint_opportunity",
  "presented_frame",
  "stdout_drain",
  "unknown",
  "unavailable",
]);
export const DiagnosticCapability = Schema.Literals([
  "observed",
  "unavailable",
  "unknown",
]);
export const DiagnosticReason = Schema.Literals([
  "signedOut",
  "outdatedServer",
  "initialLoad",
  "query",
  "write",
  "offline",
  "ready",
  "cancelled",
  "cleanEnd",
  "timeout",
  "transport",
  "authorization",
  "deletedProfile",
  "reload",
  "contractMismatch",
  "unsupported",
  "not_observed",
  "other",
  "unknown",
]);
export const CarriedSpanStage = Schema.Literals([
  "entry",
  "authentication",
  "writer_lock_wait",
  "handler",
  "domain",
  "database",
  "projection",
  "graph",
  "search_preparation",
  "search_evaluation",
  "search_meter",
  "encoding",
  "response_handoff",
  "body_completion",
  "worker_queue",
  "command",
  "job",
  "stdout",
  "ipc",
  "decode",
  "history_decode",
  "task_materialization",
]);
/**
 * The operations of an HTTP route, as the Span metadata and the request events
 * name them. The background jobs have their own list, DiagnosticJobOperation:
 * `snapshots` is the one word in both, because the daily Snapshot job and the
 * Snapshot routes both record Spans for it, told apart by the Span's stage.
 */
export const DiagnosticRouteOperation = Schema.Literals([
  "health",
  "diagnostics",
  "auth",
  "profiles",
  "profiles.lookup",
  "profiles.delete",
  "tasks.list",
  "tasks.show",
  "tasks.write",
  "tasks.move",
  "tasks.copy",
  "tasks.revert",
  "tasks.purge",
  "tasks.createSeries",
  "tasks.editSeries",
  "tasks.setRecurrence",
  "tasks.skipOccurrence",
  "tasks.depend",
  "tasks.undepend",
  "tasks.batchDepend",
  "tasks.graph",
  "tasks.attach",
  "tasks.detach",
  "tasks.labelAttachment",
  "tasks.uploadAttachment",
  "tasks.attachmentImage",
  "tasks.attachMany",
  "tasks.batchEdit",
  "tasks.importTasks",
  "reads.projects",
  "reads.tags",
  "reads.catalog",
  "reads.view",
  "reads.quickAdd",
  "history",
  "graph",
  "search",
  "stream",
  "snapshots",
  "attachments",
  "discovery",
  "profiler.ingest",
  "profiler.runs",
  "profiler.show",
  "profiler.export",
  "profiler.compare",
  "other",
  "unmatched",
]);
/**
 * The operations of a background job, the `operation` of the `job` Spans:
 * the daily Snapshot, the cleanup of expired credentials and the reminder
 * scheduler. The wire strings are those the Spans carried before this list
 * existed. `snapshots` is also a route operation (see
 * DiagnosticRouteOperation); the Span metadata accepts either list.
 */
export const DiagnosticJobOperation = Schema.Literals([
  "snapshots",
  "credentials",
  "reminders",
]);
const DiagnosticOperation = Schema.Union([
  DiagnosticRouteOperation,
  DiagnosticJobOperation,
]);
export const DiagnosticServerOperation = DiagnosticOperation;
export type DiagnosticServerOperation = typeof DiagnosticServerOperation.Type;
export const DiagnosticStatement = Schema.Literals([
  "auth.credential",
  "store.read",
  "store.write",
  "store.begin",
  "store.commit",
  "store.rollback",
  "store.projection",
  "store.graph",
  "stream.tail",
  "scheduler.due",
  "unknown",
]);
export const DiagnosticMetadata = Schema.Struct({
  reset_reason: Schema.optionalKey(
    Schema.Literals([
      "generation_changed",
      "replay_expired",
      "cursor_invalid",
      "scope_changed",
    ]),
  ),
  first_use: Schema.optionalKey(Schema.Boolean),
  lock_holder: Schema.optionalKey(
    Schema.Literals(["external_or_unknown", "none"]),
  ),
  operation: Schema.optionalKey(DiagnosticOperation),
  statement: Schema.optionalKey(DiagnosticStatement),
  rows: Schema.optionalKey(DiagnosticCount),
  bytes: Schema.optionalKey(DiagnosticCount),
  work_units: Schema.optionalKey(DiagnosticMetric),
  cache: Schema.optionalKey(
    Schema.Literals(["hit", "miss", "bypass", "unknown"]),
  ),
  error: Schema.optionalKey(
    Schema.Literals([
      "unauthorized",
      "forbidden",
      "conflict",
      "validation",
      "not_found",
      "storage",
      "internal",
      "aborted",
      "unknown",
    ]),
  ),
});
export const EngineMetadata = Schema.Struct({
  version: Schema.String.check(
    Schema.isPattern(/^(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}$/u),
  ),
  sourceId: Schema.String.check(
    Schema.isPattern(
      /^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2} [a-f0-9]{64}$/u,
    ),
  ),
});
export type EngineMetadata = typeof EngineMetadata.Type;

export const DiagnosticRunIdentity = Schema.Struct({
  run_id: DiagnosticRunId,
  process_role: DiagnosticProcessRole,
  build_id: Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{8,64}|dev)$/u)),
  contract_id: Schema.String.check(
    Schema.isPattern(/^(?:[a-f0-9]{64}|unknown)$/u),
  ),
  engine: Schema.optionalKey(EngineMetadata),
  mode: Schema.Literals(["full", "compact", "terminal", "headless", "unknown"]),
  input_kind: Schema.Literals([
    "pointer",
    "keyboard",
    "menu",
    "accessibility",
    "notification",
    "command",
    "background",
    "unknown",
  ]),
  workload: Schema.Literals([
    "cold",
    "warm",
    "empty",
    "error",
    "refusal",
    "large",
    "diagnostics_open",
    "diagnostics_closed",
    "catch_up",
    "unknown",
  ]),
});
export const DiagnosticCategory = Schema.Union([
  InteractionCategory,
  Schema.Struct({
    inventory_id: Schema.Literal("unknown"),
    subtype: Schema.Literal("unknown"),
  }),
]).annotate({ identifier: "DiagnosticCategory" });
export const DiagnosticEnvelope = Schema.Struct({
  schema_version: Schema.Literal(1),
  ...DiagnosticRunIdentity.fields,
  category: DiagnosticCategory,
  profile_ordinal: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  ),
  input_timing: Schema.optionalKey(
    Schema.Struct({
      basis: Schema.Literals(["press", "release"]),
      hold_ms: DiagnosticMetric,
      derived_from_native_selection: Schema.Boolean,
    }),
  ),
  selection_context: Schema.optionalKey(
    Schema.Struct({
      list_rows: DiagnosticCount,
      refresh_in_flight: Schema.Boolean,
      process_uptime_ms: DiagnosticMetric,
      journal_bytes: DiagnosticCount,
    }),
  ),
  request_id: Schema.optionalKey(DiagnosticRequestId),
  refresh_id: Schema.optionalKey(DiagnosticRefreshId),
  sequence: DiagnosticCount,
  monotonic_ms: DiagnosticMetric,
  clock_unit: Schema.Literal("ms"),
  wall_anchor_ms: Schema.optionalKey(DiagnosticMetric),
  trace_id: DiagnosticTraceId,
  span_id: DiagnosticSpanId,
  parent_span_id: Schema.optionalKey(DiagnosticSpanId),
  action_id: Schema.optionalKey(DiagnosticActionId),
  metadata: Schema.optionalKey(DiagnosticMetadata),
});
