import {
  AddedDependency,
  AdditionRefusal,
  BatchEdgeReport,
  type BatchEdgeRequest,
  type BatchEdgeResult,
  BearerCredential,
  type DependRequest,
  exitStatus,
  InvalidTask,
  RemovalRefusal,
  RemovedDependency,
  TaskConflict,
  TodoApi,
} from "@todo/contract";
import { Instant, type ProfileId, type TaskId } from "@todo/domain";
import type { Authority, AuthorizedAppendResult, Store } from "@todo/store";
import { Effect, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { accessError, missingProfile, storageFailure } from "./errors.ts";
import {
  type DependencyOperation,
  type HttpSpans,
  noteDependencyFault,
  noteDependencyOperation,
  noteExpectedDependencyRefusal,
} from "./tracing.ts";

const instant = () =>
  Schema.decodeUnknownSync(Instant)(new Date().toISOString());
const encodeAdditionRefusal = HttpServerResponse.schemaJson(AdditionRefusal);
const encodeRemovalRefusal = HttpServerResponse.schemaJson(RemovalRefusal);
const encodeConflict = HttpServerResponse.schemaJson(TaskConflict);
const invalidEdge =
  "Dependency change rejected. Check the Task ids and current Version, then retry.";

function dependencyError(
  result: Extract<AuthorizedAppendResult, { kind: "Refused" }>,
) {
  const error = result.dependency_error;
  switch (error?.code) {
    case "dependency_profile_mismatch":
    case "dependency_cycle":
    case "too_many_dependencies":
    case "blocked":
      return error;
    default:
      return undefined;
  }
}

type Unchanged = Extract<AuthorizedAppendResult, { kind: "Unchanged" }>;

function edgeFields(
  result: Pick<
    Unchanged,
    | "generated_at"
    | "dependent_id"
    | "blocker_id"
    | "from_version"
    | "to_version"
  >,
) {
  const { generated_at, dependent_id, blocker_id, from_version, to_version } =
    result;
  return {
    generated_at,
    dependent_id,
    blocker_id,
    from_version,
    to_version,
  };
}

function batchItem(
  index: number,
  item: AuthorizedAppendResult,
  generated_at: Instant,
): BatchEdgeResult {
  if (item.kind === "Unchanged") {
    return {
      index,
      result: {
        ...edgeFields(item),
        seq: null,
        outcome: item.outcome,
        warnings: item.warnings,
      },
    };
  }
  if (
    item.kind === "Committed" &&
    "outcome" in item &&
    item.outcome === "added"
  ) {
    return {
      index,
      result: {
        ...edgeFields(item),
        seq: item.seq,
        outcome: item.outcome,
        warnings: item.warnings,
      },
    };
  }
  if (
    item.kind === "Committed" &&
    "outcome" in item &&
    item.outcome === "removed"
  ) {
    return {
      index,
      result: {
        ...edgeFields(item),
        seq: item.seq,
        outcome: item.outcome,
        warnings: [],
      },
    };
  }
  if (item.kind === "Conflict" && item.latest) {
    return {
      index,
      exit_code: 4,
      error: {
        ...exitStatus(4),
        generated_at,
        code: "occ_conflict",
        message:
          "Task changed. Reload and retry with its current --expected-version.",
        details: { current_version: item.latest.version },
      },
    };
  }
  if (item.kind === "Refused") {
    const error = dependencyError(item);
    return {
      index,
      exit_code: 2,
      error: error ?? {
        ...exitStatus(2),
        generated_at,
        code: "invalid_args",
        message:
          "Dependency change rejected. Check both Task ids and --expected-version, then retry.",
      },
    };
  }
  if (item.kind === "auth_refused" || item.kind === "profile_deleted") {
    return {
      index,
      exit_code: 3,
      error: {
        ...exitStatus(3),
        generated_at,
        code:
          item.kind === "auth_refused" &&
          (item.detail === "write_scope" || item.detail === "profile_scope")
            ? "forbidden"
            : "auth_required",
        message:
          "Authorization changed. Sign in or choose an authorized Profile before retrying this item.",
      },
    };
  }
  return {
    index,
    exit_code: 1,
    error: {
      ...exitStatus(1),
      generated_at,
      code: "runtime",
      message: "Storage failed. Check server status and retry this item.",
    },
  };
}

function singleRefusal(result: AuthorizedAppendResult, add: boolean) {
  return Effect.gen(function* () {
    if (result.kind === "auth_refused")
      return yield* Effect.fail(accessError(result));
    if (result.kind === "profile_deleted")
      return yield* Effect.fail(missingProfile());
    if (result.kind === "profile_absent") {
      noteExpectedDependencyRefusal();
      return yield* Effect.fail(storageFailure());
    }
    if (result.kind === "Conflict" && result.latest)
      return yield* encodeConflict(
        { _tag: "Conflict", ...exitStatus(4), latest: result.latest },
        { status: 409 },
      ).pipe(Effect.orDie);
    if (result.kind === "Refused") {
      const error = dependencyError(result);
      if (add && error)
        return yield* encodeAdditionRefusal(error, { status: 422 }).pipe(
          Effect.orDie,
        );
      if (error?.code === "dependency_profile_mismatch")
        return yield* encodeRemovalRefusal(error, { status: 422 }).pipe(
          Effect.orDie,
        );
      return yield* Effect.fail(new InvalidTask({ message: invalidEdge }));
    }
    return yield* Effect.fail(storageFailure());
  });
}

function batchBody(
  generated_at: Instant,
  dry_run: boolean,
  results: readonly BatchEdgeResult[],
  operation_position?: Extract<
    BatchEdgeReport,
    { dry_run: false }
  >["operation_position"],
): BatchEdgeReport {
  if (dry_run)
    return {
      generated_at,
      dry_run: true,
      results: results.map((item) =>
        "result" in item
          ? { ...item, result: { ...item.result, dry_run: true } }
          : item,
      ),
    };
  return {
    generated_at,
    dry_run: false,
    results,
    ...(operation_position ? { operation_position } : {}),
  };
}

export function dependencyWriteHandlers({
  authority,
  store,
  spans,
  wake,
}: {
  readonly authority: Authority;
  readonly store: Store;
  readonly spans: HttpSpans;
  readonly wake?: () => void;
}) {
  function append(
    operation: Extract<DependencyOperation, "tasks.depend" | "tasks.undepend">,
    params: { readonly profile: ProfileId; readonly task: TaskId },
    payload: DependRequest,
  ) {
    return Effect.gen(function* () {
      noteDependencyOperation(operation);
      const credential = yield* BearerCredential;
      return yield* Effect.tryPromise({
        try: () =>
          authority.append(
            {
              credential,
              profile: params.profile,
              generation: store.readCut(() => undefined).marker.generation,
              occurredAt: instant(),
              observe: spans.observe,
              command: {
                kind:
                  operation === "tasks.depend"
                    ? "AddDependency"
                    : "RemoveDependency",
                dependent_id: params.task,
                blocker_id: payload.blocker_id,
                expectedVersion: payload.from_version,
              },
            },
            wake,
          ),
        catch: storageFailure,
      });
    });
  }

  const added = spans.encode(AddedDependency);
  const removed = spans.encode(RemovedDependency);
  const batchResponse = spans.encode(BatchEdgeReport);
  function batch(profile: ProfileId, input: BatchEdgeRequest) {
    return Effect.gen(function* () {
      noteDependencyOperation("tasks.batchDepend");
      const credential = yield* BearerCredential;
      const result = yield* Effect.tryPromise({
        try: () =>
          authority.appendDependencyBatch(
            { credential, profile },
            input,
            spans.observe,
            wake,
          ),
        catch: storageFailure,
      });
      switch (result.kind) {
        case "auth_refused":
          return yield* Effect.fail(accessError(result));
        case "profile_deleted":
          return yield* Effect.fail(missingProfile());
        case "profile_absent": {
          noteExpectedDependencyRefusal();
          const generated_at = instant();
          return batchBody(
            generated_at,
            input.dry_run === true,
            input.items.map((_, index) =>
              batchItem(index, result, generated_at),
            ),
          );
        }
        case "batch":
          if (result.results.some((item) => item.kind === "Failed"))
            noteDependencyFault();
          return batchBody(
            result.generated_at,
            result.dry_run,
            result.results.map((item, index) =>
              batchItem(index, item, result.generated_at),
            ),
            result.position,
          );
      }
    }).pipe(batchResponse);
  }

  return {
    depend: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "depend",
      ({ params, payload }) =>
        append("tasks.depend", params, payload).pipe(
          Effect.flatMap((result) => {
            if (result.kind === "Unchanged")
              return added(
                Effect.succeed({
                  ...edgeFields(result),
                  seq: null,
                  outcome: result.outcome,
                  warnings: result.warnings,
                }),
              );
            if (
              result.kind === "Committed" &&
              "outcome" in result &&
              result.outcome === "added"
            )
              return added(
                Effect.succeed({
                  ...edgeFields(result),
                  seq: result.seq,
                  outcome: result.outcome,
                  warnings: result.warnings,
                  operation_position: result.position,
                }),
              );
            return singleRefusal(result, true);
          }),
        ),
    ),
    undepend: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "undepend",
      ({ params, payload }) =>
        append("tasks.undepend", params, payload).pipe(
          Effect.flatMap((result) => {
            if (result.kind === "Unchanged")
              return removed(
                Effect.succeed({
                  ...edgeFields(result),
                  seq: null,
                  outcome: result.outcome,
                  warnings: result.warnings,
                }),
              );
            if (
              result.kind === "Committed" &&
              "outcome" in result &&
              result.outcome === "removed"
            )
              return removed(
                Effect.succeed({
                  ...edgeFields(result),
                  seq: result.seq,
                  outcome: result.outcome,
                  warnings: [],
                  operation_position: result.position,
                }),
              );
            return singleRefusal(result, false);
          }),
        ),
    ),
    batchDepend: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "batchDepend",
      ({ params, payload }) => batch(params.profile, payload),
    ),
  };
}
