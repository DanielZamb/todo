import {
  BadRequest,
  BearerCredential,
  Forbidden,
  NotFound,
  RecordingBadRequest,
  RecordingCompare,
  RecordingConflict,
  RecordingExport,
  RecordingReceipt,
  RecordingRunList,
  RecordingShow,
  ServiceUnavailable,
  TodoApi,
  Unauthorized,
} from "@todo/contract";
import { Instant } from "@todo/domain";
import {
  admissionIncomplete,
  recordingBadRequestRefusals,
  recordingConflictRefusals,
  recordingNotFoundRefusals,
  recordingUnavailableRefusals,
} from "@todo/profiler";
import type { ShowPage, startRecorder } from "@todo/profiler/recorder";
import type { Authority } from "@todo/store";
import { Effect, type Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import {
  hasDirectLoopback,
  profilerIsOff,
  profilerOffMessage,
} from "./admission.ts";
import { accessError, storage } from "./errors.ts";
import { type HttpSpans, noteTaskOperation } from "./tracing.ts";

export type OwnerProfilerRecorder = Pick<
  ReturnType<ReturnType<typeof startRecorder>["owner"]>,
  "ingest" | "runs" | "read" | "show" | "compare"
>;

export interface ProfilerRecorderSource {
  readonly owner: (
    check: (credential: string) => "current-owner-session" | "denied",
  ) => OwnerProfilerRecorder;
}

type ProfilerOperation =
  | "profiler.ingest"
  | "profiler.runs"
  | "profiler.show"
  | "profiler.export"
  | "profiler.compare";

type ProfilerAuthority = Pick<Authority, "diagnosticsRead" | "ownerPermit">;

type WorkerFailureKind =
  | "denied"
  | "invalid_batch"
  | "invalid_read"
  | "expired_cursor"
  | "capacity"
  | "held_reader"
  | "unavailable"
  | "deadline"
  | "queue_full";

const nowInstant = () => Instant.make(new Date().toISOString());

const unavailableError = (
  reason:
    | "unavailable"
    | "capacity"
    | "held_reader"
    | "deadline"
    | "queue_full" = "unavailable",
) =>
  new ServiceUnavailable({
    reason,
    message: recordingUnavailableRefusals[reason],
  });

function enterProfiler(
  authority: ProfilerAuthority,
  operation: ProfilerOperation,
  allowedHosts: ReadonlySet<string>,
) {
  return Effect.gen(function* () {
    noteTaskOperation(operation);
    if (profilerIsOff(allowedHosts))
      return yield* Effect.fail(new Forbidden({ message: profilerOffMessage }));
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!hasDirectLoopback(request.headers)) {
      return yield* Effect.fail(
        new Forbidden({ message: "direct_loopback_required" }),
      );
    }
    const credential = yield* BearerCredential;
    const read = yield* storage(() =>
      authority.diagnosticsRead(credential, () => true),
    );
    if (read.kind !== "read") return yield* Effect.fail(accessError(read));
    return { credential, request };
  });
}

function recheckDenied(authority: ProfilerAuthority, credential: string) {
  return Effect.gen(function* () {
    const read = yield* storage(() =>
      authority.diagnosticsRead(credential, () => true),
    );
    return yield* Effect.fail(
      read.kind !== "read"
        ? accessError(read)
        : new Unauthorized({ message: "session_revoked" }),
    );
  });
}

function mapFailure(
  authority: ProfilerAuthority,
  credential: string,
  kind: WorkerFailureKind,
  invalidMessage: string,
) {
  switch (kind) {
    case "denied":
      return recheckDenied(authority, credential);
    case "invalid_batch":
    case "invalid_read":
      return Effect.fail(new BadRequest({ message: invalidMessage }));
    case "expired_cursor":
      return Effect.fail(
        new BadRequest({ message: recordingBadRequestRefusals.expired_cursor }),
      );
    case "capacity":
    case "held_reader":
    case "unavailable":
    case "deadline":
    case "queue_full":
      return Effect.fail(unavailableError(kind));
  }
}

function toShow(page: ShowPage, generatedAt: typeof Instant.Type) {
  return {
    generated_at: generatedAt,
    run: page.run,
    summary: [...page.summary],
    omitted_groups: page.omitted_groups,
    clock_discontinuities: page.clock_discontinuities,
    sequence_gaps: page.sequence_gaps,
    recovery_uncertain: page.recovery_uncertain,
    unattributed_lost_starts: page.unattributed_lost_starts,
    status: page.status,
  };
}

function encodeNoStore<
  S extends Schema.ConstraintCodec<unknown, unknown, never, never>,
>(spans: HttpSpans, schema: S) {
  return <E, R>(run: Effect.Effect<S["Type"], E, R>) =>
    run.pipe(
      spans.encode(schema),
      Effect.map((response) =>
        HttpServerResponse.setHeader(response, "cache-control", "no-store"),
      ),
    );
}

/**
 * The five persistent profiler routes (`/diagnostics/profiler/*`): off when
 * other hosts are allowed, strictly direct-loopback, anti-proxy, Owner-Session
 * audited, uncached (`no-store`), and backed by the persistent worker recorder
 * when available.
 */
export function profilerHandlers({
  authority,
  spans,
  recorder,
  allowedHosts,
}: {
  readonly authority: ProfilerAuthority;
  readonly spans: HttpSpans;
  readonly allowedHosts: ReadonlySet<string>;
  readonly recorder?: ProfilerRecorderSource | undefined;
}) {
  const owner = recorder?.owner(authority.ownerPermit);
  const enter = (operation: ProfilerOperation) =>
    enterProfiler(authority, operation, allowedHosts);
  const runRecorder = <A>(
    task: (client: OwnerProfilerRecorder) => Promise<A>,
  ) =>
    owner
      ? Effect.tryPromise({
          try: () => task(owner),
          catch: () => unavailableError("unavailable"),
        })
      : Effect.fail(unavailableError("unavailable"));

  return {
    ingest: HttpApiBuilder.handler(TodoApi, "profiler", "ingest", ({ query }) =>
      Effect.gen(function* () {
        const { credential, request } = yield* enter("profiler.ingest");
        if (!owner) return yield* Effect.fail(unavailableError("unavailable"));
        const rawText = yield* request.text.pipe(
          Effect.mapError(
            () => new BadRequest({ message: "Invalid recording batch" }),
          ),
        );
        const dryRun = query.dry_run === "true";
        const reply = yield* runRecorder((client) =>
          client.ingest(credential, () => rawText, { dryRun }),
        );
        switch (reply.kind) {
          case "stored":
          case "validated":
            return {
              generated_at: nowInstant(),
              accepted: true as const,
              durability: reply.kind,
              duplicate: reply.duplicate,
              dry_run: dryRun,
              events: reply.events,
              admission: reply.admission,
              status: reply.status,
            };
          case "batch_conflict":
          case "sequence_conflict":
          case "run_conflict":
          case "action_conflict":
            return yield* Effect.fail(
              new RecordingConflict({
                reason: reply.kind,
                message: recordingConflictRefusals[reply.kind],
                ...(reply.recovery !== undefined
                  ? { recovery: reply.recovery }
                  : {}),
              }),
            );
          default:
            return yield* mapFailure(
              authority,
              credential,
              reply.kind,
              "Invalid recording batch",
            );
        }
      }).pipe(encodeNoStore(spans, RecordingReceipt)),
    ),
    runs: HttpApiBuilder.handler(TodoApi, "profiler", "runs", ({ query }) =>
      Effect.gen(function* () {
        const { credential } = yield* enter("profiler.runs");
        const reply = yield* runRecorder((client) =>
          client.runs(credential, query.cursor ?? 0),
        );
        if (reply.kind === "runs") {
          return {
            generated_at: nowInstant(),
            runs: [...reply.items],
            next_cursor: reply.next,
            status: reply.status,
          };
        }
        return yield* mapFailure(
          authority,
          credential,
          reply.kind,
          "Invalid recording runs query",
        );
      }).pipe(encodeNoStore(spans, RecordingRunList)),
    ),
    show: HttpApiBuilder.handler(TodoApi, "profiler", "show", ({ params }) =>
      Effect.gen(function* () {
        const { credential } = yield* enter("profiler.show");
        const reply = yield* runRecorder((client) =>
          client.show(credential, params.run),
        );
        switch (reply.kind) {
          case "show":
            return toShow(reply, nowInstant());
          case "missing":
            return yield* Effect.fail(
              new NotFound({ message: recordingNotFoundRefusals.missing_run }),
            );
          case "recording_changed":
            return yield* Effect.fail(
              new RecordingConflict({
                reason: "recording_changed",
                message: recordingConflictRefusals.recording_changed,
              }),
            );
          default:
            return yield* mapFailure(
              authority,
              credential,
              reply.kind,
              "Invalid recording run request",
            );
        }
      }).pipe(encodeNoStore(spans, RecordingShow)),
    ),
    export: HttpApiBuilder.handler(
      TodoApi,
      "profiler",
      "export",
      ({ params, query }) =>
        Effect.gen(function* () {
          const { credential } = yield* enter("profiler.export");
          const cursor = query.cursor ?? 0;
          const reply = yield* runRecorder((client) =>
            client.read(credential, params.run, cursor),
          );
          switch (reply.kind) {
            case "page": {
              const includeBatch =
                reply.events.length > 0 ||
                (cursor === 0 && admissionIncomplete(reply.run.admission));
              return {
                generated_at: nowInstant(),
                batches: includeBatch
                  ? [
                      {
                        schema_version: 1 as const,
                        batch_id: reply.batch_id,
                        run: reply.run,
                        events: [...reply.events],
                      },
                    ]
                  : [],
                next_cursor: reply.next,
                status: reply.status,
              };
            }
            case "missing":
              return yield* Effect.fail(
                new NotFound({
                  message: recordingNotFoundRefusals.missing_run,
                }),
              );
            case "expired_cursor":
              return yield* Effect.fail(
                new RecordingBadRequest({
                  reason: "expired_cursor",
                  message: recordingBadRequestRefusals.expired_cursor,
                }),
              );
            default:
              return yield* mapFailure(
                authority,
                credential,
                reply.kind,
                "Invalid recording export query",
              );
          }
        }).pipe(encodeNoStore(spans, RecordingExport)),
    ),
    compare: HttpApiBuilder.handler(
      TodoApi,
      "profiler",
      "compare",
      ({ query }) =>
        Effect.gen(function* () {
          const { credential } = yield* enter("profiler.compare");
          const reply = yield* runRecorder((client) =>
            client.compare(credential, query.before, query.after),
          );
          switch (reply.kind) {
            case "compare": {
              const generatedAt = nowInstant();
              return {
                generated_at: generatedAt,
                before: toShow(reply.before, generatedAt),
                after: toShow(reply.after, generatedAt),
                comparable: true as const,
              };
            }
            case "missing":
              return yield* Effect.fail(
                new NotFound({
                  message: recordingNotFoundRefusals.missing_run,
                }),
              );
            case "incomparable":
              return yield* Effect.fail(
                new RecordingBadRequest({
                  reason: reply.reason,
                  message: recordingBadRequestRefusals[reply.reason],
                }),
              );
            case "recording_changed":
              return yield* Effect.fail(
                new RecordingConflict({
                  reason: "recording_changed",
                  message: recordingConflictRefusals.recording_changed,
                }),
              );
            default:
              return yield* mapFailure(
                authority,
                credential,
                reply.kind,
                "Invalid recording compare query",
              );
          }
        }).pipe(encodeNoStore(spans, RecordingCompare)),
    ),
  };
}
