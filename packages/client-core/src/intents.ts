import {
  AddedDependency,
  AttachManyReport,
  BatchEdgeReport,
  BatchEditReport,
  Conflict,
  ImportReport,
  type OperationPosition,
  type PurgeReport,
  RemovedDependency,
  type Through,
} from "@todo/contract";
import type { DependencyWarning, Task, TaskId } from "@todo/domain";
import { type Effect, Schema } from "effect";
import type { ProfileScope } from "./client.ts";
import { ClientFailure, HttpRefusal, unknownWriteOutcome } from "./failures.ts";
import type { TodoHttpApi } from "./http.ts";
import type { RequestOptions, RequestTrace } from "./observation.ts";

export type BulkReport = BatchEditReport | ImportReport;
export type IntentOptions = RequestOptions & { readonly task?: TaskId };
export type PendingIntent = { readonly id: number; readonly task?: TaskId };
export type IntentOutcome =
  | {
      readonly kind: "settled";
      readonly operation_position: OperationPosition;
      // The Task the write created: the reply's Task when it is not the Task
      // the Intent targeted (Create Series, Copy, a new Task). It is set only
      // once the local snapshot covers the write's position, so a caller can
      // select it at once.
      readonly created?: TaskId;
      // The Dependency warnings the write's reply carried (a Task with many Dependencies, a redundant edge), kept until
      // the snapshot covers the position, like `created`.
      readonly warnings?: readonly DependencyWarning[];
      readonly bulkReport?: BulkReport;
      readonly batchEdges?: BatchEdgeReport;
      readonly attachMany?: AttachManyReport;
      readonly trace?: RequestTrace;
    }
  // The write changed nothing: an edge that was already there, or already gone, or a dry-run / no-op batch reply.
  // The server answers it with no operation position, so there is nothing to wait for in the snapshot.
  | {
      readonly kind: "unchanged";
      readonly bulkReport?: BulkReport;
      readonly batchEdges?: BatchEdgeReport;
      readonly attachMany?: AttachManyReport;
      readonly trace?: RequestTrace;
    }
  | {
      readonly kind: "refused";
      readonly reason: string;
      readonly current: Task | null;
      readonly refusal: HttpRefusal;
    }
  | {
      readonly kind: "unknown";
      readonly code: "write_outcome_unknown";
      readonly reason: string;
      readonly recovery: { readonly kind: "history"; readonly task?: TaskId };
    }
  | { readonly kind: "failed"; readonly error: ClientFailure }
  | { readonly kind: "stale_scope" };

export type IntentSubmission = {
  readonly id: number;
  readonly result: Promise<IntentOutcome>;
};

type WriteReply =
  | {
      readonly operation_position?: OperationPosition;
      readonly id?: TaskId;
    }
  | typeof PurgeReport.Type
  // A Dependency edge's reply, which names no position when it changed nothing.
  | typeof AddedDependency.Type
  | typeof RemovedDependency.Type
  | BatchEditReport
  | ImportReport
  | BatchEdgeReport
  | AttachManyReport;
type WriteCall = (
  api: TodoHttpApi,
  profile: ProfileScope["profile"],
) => Effect.Effect<WriteReply, unknown>;

export type SyncedProfileScope = ProfileScope & {
  submitIntent(call: WriteCall, options?: IntentOptions): IntentSubmission;
};

type Intent = PendingIntent & {
  readonly trace: RequestTrace | undefined;
  readonly finish: (outcome: IntentOutcome) => void;
  position: OperationPosition | undefined;
  created?: TaskId;
  warnings?: readonly DependencyWarning[];
  bulkReport?: BulkReport;
  batchEdges?: BatchEdgeReport;
  attachMany?: AttachManyReport;
  readonly transmission?: AbortController;
  sent?: Promise<void>;
};

export type ConfirmedIntent = Omit<
  Intent,
  "transmission" | "sent" | "position"
> & {
  readonly position: OperationPosition;
};

const emptyPending: readonly PendingIntent[] = [];
const stale = { kind: "stale_scope" } satisfies IntentOutcome;
const decodeConflict = Schema.decodeUnknownOption(Conflict);
// A Dependency edge's own reply (`depend` and `undepend`): `unchanged` when it changed nothing, warnings when it added an
// edge. It is recognised by its whole shape, never by a top-level `outcome` alone: the word means other things in other
// replies (an attachment or import row's `unchanged` is one item of a batch).
const isEdgeReply = Schema.is(
  Schema.Union([AddedDependency, RemovedDependency]),
);
const isBulkReport = Schema.is(Schema.Union([BatchEditReport, ImportReport]));
const isBatchEdgeReply = Schema.is(BatchEdgeReport);
const isAttachManyReply = Schema.is(AttachManyReport);
const decodeReason = Schema.decodeUnknownOption(
  Schema.Struct({ message: Schema.String }),
);

export function createIntents({
  getThrough,
  publish,
  confirmed = [],
}: {
  readonly getThrough: () => Through | undefined;
  readonly publish: () => void;
  readonly confirmed?: readonly ConfirmedIntent[];
}) {
  let nextId = confirmed.reduce((last, intent) => Math.max(last, intent.id), 0);
  const pending = new Map<number, Intent>(
    confirmed.map((intent) => [intent.id, intent]),
  );
  let visible: readonly PendingIntent[] = emptyPending;
  let transferring = false;

  function refresh() {
    visible =
      pending.size === 0
        ? emptyPending
        : Array.from(pending.values(), ({ id, task }) =>
            task === undefined ? { id } : { id, task },
          );
  }
  refresh();

  return {
    getPending: () => visible,
    traceForPatch(before: Through, next: Through) {
      if (next.generation !== before.generation || next.seq <= before.seq)
        return;
      for (const { position, trace } of pending.values()) {
        if (
          position?.generation === next.generation &&
          position.seq === next.seq
        )
          return trace;
      }
    },
    bind(scope: ProfileScope): SyncedProfileScope {
      return {
        ...scope,
        submitIntent(call, options = {}) {
          const id = ++nextId;
          const result = new Promise<IntentOutcome>((finish) => {
            if (transferring) {
              finish(stale);
              return;
            }
            const admitted = scope.commit(() => {
              const transmission = new AbortController();
              const intent: Intent = {
                id,
                ...(options.task === undefined ? {} : { task: options.task }),
                trace: options.trace,
                finish,
                position: undefined,
                transmission,
              };
              pending.set(id, intent);
              refresh();
              const signal = options.signal
                ? AbortSignal.any([transmission.signal, options.signal])
                : transmission.signal;
              intent.sent = Promise.resolve().then(() =>
                send(scope, intent, call, { ...options, signal }),
              );
              publish();
            });
            if (!admitted) finish(stale);
          });
          return { id, result };
        },
      };
    },
    advance(through: Through, bootstrap: boolean) {
      let changed = false;
      for (const intent of pending.values()) {
        const position = intent.position;
        if (position && covers(through, position)) {
          finish(intent, settled(intent, position));
        } else if (bootstrap && position?.generation !== through.generation) {
          finish(intent, unknown(intent));
        } else {
          continue;
        }
        changed = true;
      }
      if (changed) refresh();
    },
    clear(reason: "stale_scope" | "unknown") {
      for (const intent of pending.values()) {
        const carried =
          intent.position !== undefined &&
          (transferring || !intent.transmission);
        finish(
          intent,
          reason === "unknown" || carried ? unknown(intent) : stale,
        );
      }
      refresh();
    },
    async transfer(preserve: boolean) {
      if (transferring) return [];
      transferring = true;
      const sending = [...pending.values()].filter(
        (intent) => !intent.position,
      );
      for (const intent of sending) intent.transmission?.abort();
      await Promise.all(sending.map((intent) => intent.sent));
      const carried: ConfirmedIntent[] = [];
      for (const intent of pending.values()) {
        const { position, id, task, trace, finish: resolve } = intent;
        if (preserve && position) {
          carried.push({
            id,
            ...(task === undefined ? {} : { task }),
            ...(intent.created === undefined
              ? {}
              : { created: intent.created }),
            ...(intent.warnings === undefined
              ? {}
              : { warnings: intent.warnings }),
            ...(intent.bulkReport === undefined
              ? {}
              : { bulkReport: intent.bulkReport }),
            ...(intent.batchEdges === undefined
              ? {}
              : { batchEdges: intent.batchEdges }),
            ...(intent.attachMany === undefined
              ? {}
              : { attachMany: intent.attachMany }),
            trace,
            finish: resolve,
            position,
          });
          pending.delete(id);
        } else finish(intent, unknown(intent));
      }
      refresh();
      return carried;
    },
  };

  function finish(intent: Intent, outcome: IntentOutcome) {
    pending.delete(intent.id);
    intent.finish(outcome);
  }

  async function send(
    scope: ProfileScope,
    intent: Intent,
    call: WriteCall,
    options: IntentOptions,
  ) {
    let reply: WriteReply;
    try {
      reply = await scope.request(call, options);
    } catch (error) {
      complete(() => refusal(error, intent));
      return;
    }
    complete(() => {
      const bulkReport = isBulkReport(reply) ? reply : undefined;
      const batchEdges = isBatchEdgeReply(reply) ? reply : undefined;
      const attachMany = isAttachManyReply(reply) ? reply : undefined;
      const position =
        "operation_position" in reply ? reply.operation_position : undefined;
      if (!position) {
        if (bulkReport) {
          intent.bulkReport = bulkReport;
          return unchanged(intent);
        }
        if (batchEdges) {
          intent.batchEdges = batchEdges;
          return unchanged(intent);
        }
        if (attachMany) {
          intent.attachMany = attachMany;
          return unchanged(intent);
        }
        return isEdgeReply(reply) && reply.outcome === "unchanged"
          ? unchanged(intent)
          : unknown(intent);
      }
      if ("id" in reply && reply.id !== undefined && reply.id !== intent.task)
        intent.created = reply.id;
      if (isEdgeReply(reply) && reply.warnings.length > 0)
        intent.warnings = reply.warnings;
      if (bulkReport) intent.bulkReport = bulkReport;
      if (batchEdges) intent.batchEdges = batchEdges;
      if (attachMany) intent.attachMany = attachMany;
      const through = getThrough();
      if (through && covers(through, position))
        return settled(intent, position);
      intent.position = position;
      return undefined;
    });

    function complete(outcome: () => IntentOutcome | undefined) {
      scope.commit(() => {
        if (!pending.has(intent.id)) return;
        const value = outcome();
        if (!value) return;
        finish(intent, value);
        refresh();
        publish();
      });
    }
  }
}

function covers(through: Through, position: OperationPosition) {
  return (
    through.generation === position.generation && through.seq >= position.seq
  );
}

function settled(intent: Intent, position: OperationPosition): IntentOutcome {
  return {
    kind: "settled",
    operation_position: position,
    ...(intent.created === undefined ? {} : { created: intent.created }),
    ...(intent.warnings === undefined ? {} : { warnings: intent.warnings }),
    ...(intent.bulkReport === undefined
      ? {}
      : { bulkReport: intent.bulkReport }),
    ...(intent.batchEdges === undefined
      ? {}
      : { batchEdges: intent.batchEdges }),
    ...(intent.attachMany === undefined
      ? {}
      : { attachMany: intent.attachMany }),
    ...(intent.trace === undefined ? {} : { trace: intent.trace }),
  };
}

function unchanged(intent: Intent): IntentOutcome {
  return {
    kind: "unchanged",
    ...(intent.bulkReport === undefined
      ? {}
      : { bulkReport: intent.bulkReport }),
    ...(intent.batchEdges === undefined
      ? {}
      : { batchEdges: intent.batchEdges }),
    ...(intent.attachMany === undefined
      ? {}
      : { attachMany: intent.attachMany }),
    ...(intent.trace === undefined ? {} : { trace: intent.trace }),
  };
}

function unknown({ task }: PendingIntent): IntentOutcome {
  return {
    kind: "unknown",
    code: "write_outcome_unknown",
    reason: unknownWriteOutcome().message,
    recovery:
      task === undefined ? { kind: "history" } : { kind: "history", task },
  };
}

export function retireConfirmation(intent: ConfirmedIntent) {
  intent.finish(unknown(intent));
}

function refusal(error: unknown, intent: PendingIntent): IntentOutcome {
  if (error instanceof HttpRefusal) {
    const conflict = decodeConflict(error.body);
    const reason = decodeReason(error.body);
    return {
      kind: "refused",
      reason:
        conflict._tag === "Some"
          ? conflict.value.latest === null
            ? "The new Task conflicts with existing data."
            : "The Task Version is stale. Review the current Task before making another edit."
          : reason._tag === "Some"
            ? reason.value.message
            : error.message,
      current: conflict._tag === "Some" ? conflict.value.latest : null,
      refusal: error,
    };
  }
  if (
    error instanceof ClientFailure &&
    ![
      "write_outcome_unknown",
      "invalid_response",
      "incompatible_contract",
    ].includes(error.code)
  )
    return { kind: "failed", error };
  return unknown(intent);
}
