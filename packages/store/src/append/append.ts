import { Instant, ProfileId, type Task } from "@todo/domain";
import { Schema } from "effect";
import { insertTask, readTask, updateTask } from "../projection/tasks.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { instantInput, type TaskCommand } from "./command.ts";
import type { TaskRefusalReason } from "./facts.ts";
import { record } from "./log.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { Refusal } from "./rejection.ts";
import { resolveTask } from "./resolve.ts";

const Generation = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const readGeneration = Schema.decodeUnknownSync(
  Schema.Struct({ generation: Generation }),
);
const readEnvelope = Schema.decodeUnknownSync(
  Schema.Struct({
    actor: Schema.NonEmptyString,
    profile: ProfileId,
    generation: Generation,
    occurredAt: Instant,
  }),
);

function generationOf(reader: ReadLease) {
  const [row] = reader.all(
    "SELECT generation FROM store_state WHERE singleton = 1",
  );
  return readGeneration(row).generation;
}

export interface AppendInput {
  readonly actor: string;
  /** Profile already authorized by the server for this command. */
  readonly profile: ProfileId;
  readonly generation: number;
  readonly occurredAt: Instant;
  readonly command: TaskCommand;
  readonly observe?: AppendObserver;
}

export type AppendResult =
  | {
      readonly kind: "Committed";
      readonly seq: number;
      readonly task: Task;
      readonly wake: "not_requested" | "delivered" | "failed";
    }
  | {
      readonly kind: "Conflict";
      readonly seq: number;
      readonly latest: Task | null;
    }
  | {
      readonly kind: "Refused";
      readonly seq: number;
      readonly reason: Exclude<TaskRefusalReason, "conflict">;
    }
  | {
      readonly kind: "Failed";
      readonly stage: "command" | "write" | "refusal";
      readonly cause: unknown;
    };

/**
 * Commits one Task command or records its refusal. The server supplies the
 * authorized Profile and the Generation and Version the caller worked from.
 * The optional wake is a post-commit hint to the Patch reader.
 */
export async function append(
  store: Store,
  input: AppendInput,
  wake?: () => void | Promise<void>,
): Promise<AppendResult> {
  const { command, observe } = input;
  let envelope: ReturnType<typeof readEnvelope>;
  try {
    envelope = readEnvelope(input);
    if (command?.kind !== "CreateTask" && command?.kind !== "EditTask")
      throw new Error("Unsupported Task command");
  } catch (cause) {
    return { kind: "Failed", stage: "command", cause };
  }
  const { actor, profile, generation, occurredAt } = envelope;
  const spans = appendObservations(observe);
  let committed: { seq: number; task: Task };
  try {
    committed = withWriter(store, (writer) => {
      const currentGeneration = generationOf(writer);
      const [profileRow] = writer.all(
        "SELECT id FROM profiles WHERE id = ?",
        profile,
      );
      const activeProfile = profileRow === undefined ? null : profile;
      const refuse = (reason: TaskRefusalReason) =>
        new Refusal(
          reason,
          currentGeneration,
          activeProfile,
          command,
          occurredAt,
        );

      const decision = spans.phase(
        "domain",
        () => {
          if (generation !== currentGeneration)
            return { kind: "refused", reason: "stale_generation" } as const;
          if (activeProfile === null)
            return { kind: "refused", reason: "profile_mismatch" } as const;
          if (!Schema.is(instantInput)(occurredAt))
            return { kind: "refused", reason: "validation" } as const;
          return resolveTask(writer, activeProfile, occurredAt, command);
        },
        (result) =>
          result.kind === "accepted"
            ? "completed"
            : result.reason === "conflict"
              ? "conflicted"
              : "refused",
      );
      if (decision.kind === "refused") throw refuse(decision.reason);

      const { before, event, task } = decision;
      const seq = record(writer, actor, {
        outcome: "committed",
        profile,
        event,
        fromVersion: before?.version ?? null,
        toVersion: task.version,
      });
      const applied = spans.phase(
        "projection",
        () => {
          if (!before) return insertTask(writer, task);
          updateTask(writer, before, task);
          return true;
        },
        (applied) => (applied ? "completed" : "conflicted"),
      );
      if (!applied) throw refuse("conflict");
      return { seq, task };
    });
  } catch (cause) {
    if (!(cause instanceof Refusal))
      return { kind: "Failed", stage: "write", cause };
    try {
      return withWriter(store, (writer): AppendResult => {
        if (generationOf(writer) !== cause.generation)
          throw new Error("Generation changed before refusal persistence");
        const seq = record(writer, actor, {
          outcome: "rejected",
          refusal: cause,
        });
        if (cause.reason !== "conflict")
          return { kind: "Refused", seq, reason: cause.reason };
        const id = command.kind === "CreateTask" ? null : cause.event.task_id;
        const latest = id === null ? null : readTask(writer, profile, id);
        return {
          kind: "Conflict",
          seq,
          latest: latest?.deleted_at === null ? latest : null,
        };
      });
    } catch (refusalCause) {
      return { kind: "Failed", stage: "refusal", cause: refusalCause };
    }
  } finally {
    spans.deliver();
  }

  if (!wake) return { kind: "Committed", ...committed, wake: "not_requested" };
  try {
    await wake();
    return { kind: "Committed", ...committed, wake: "delivered" };
  } catch {
    return { kind: "Committed", ...committed, wake: "failed" };
  }
}
