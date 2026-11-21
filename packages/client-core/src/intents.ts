import { Conflict, type OperationPosition, type Through } from "@todo/contract";
import type { Task, TaskId } from "@todo/domain";
import { type Effect, Schema } from "effect";
import type { ProfileScope } from "./client.ts";
import { ClientFailure, HttpRefusal, unknownWriteOutcome } from "./failures.ts";
import type { TodoHttpApi } from "./http.ts";
import type { RequestOptions, RequestTrace } from "./observation.ts";

export type IntentOptions = RequestOptions & { readonly task?: TaskId };
export type PendingIntent = { readonly id: number; readonly task?: TaskId };
export type IntentOutcome =
  | {
      readonly kind: "settled";
      readonly operation_position: OperationPosition;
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

type WriteReply = { readonly operation_position?: OperationPosition };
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
};

const emptyPending: readonly PendingIntent[] = [];
const stale = { kind: "stale_scope" } satisfies IntentOutcome;
const decodeConflict = Schema.decodeUnknownOption(Conflict);
const decodeReason = Schema.decodeUnknownOption(
  Schema.Struct({ message: Schema.String }),
);

export function createIntents({
  getThrough,
  publish,
}: {
  readonly getThrough: () => Through | undefined;
  readonly publish: () => void;
}) {
  let nextId = 0;
  const pending = new Map<number, Intent>();
  let visible: readonly PendingIntent[] = emptyPending;

  function refresh() {
    visible =
      pending.size === 0
        ? emptyPending
        : Array.from(pending.values(), ({ id, task }) =>
            task === undefined ? { id } : { id, task },
          );
  }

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
            const admitted = scope.commit(() => {
              const intent: Intent = {
                id,
                ...(options.task === undefined ? {} : { task: options.task }),
                trace: options.trace,
                finish,
                position: undefined,
              };
              pending.set(id, intent);
              refresh();
              publish();
              void send(scope, intent, call, options);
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
        finish(intent, reason === "stale_scope" ? stale : unknown(intent));
      }
      refresh();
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
      const position = reply.operation_position;
      if (!position) return unknown(intent);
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
