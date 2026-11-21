import { Instant, ProfileId, type Task } from "@todo/domain";
import { Schema } from "effect";
import { projectDependency } from "../projection/dependencies.ts";
import { insertTask, readTask, updateTask } from "../projection/tasks.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { decodeDependency, instantInput, type TaskCommand } from "./command.ts";
import type { DependencyError, TaskRefusalReason } from "./facts.ts";
import { record } from "./log.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { Refusal } from "./rejection.ts";
import { resolveTask, type TaskDecision } from "./resolve.ts";
import {
  type ChangedDependencyReport,
  type DependencyResolution,
  resolveDependency,
  type UnchangedDependency,
} from "./resolve-dependency.ts";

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

function decisionOutcome(
  decision:
    | { readonly kind: "refused"; readonly reason: string }
    | { readonly kind: "accepted" | "Unchanged" },
) {
  if (decision.kind !== "refused") return "completed";
  return decision.reason === "conflict" ? "conflicted" : "refused";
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

type Applied = {
  readonly seq: number;
  readonly task: Task;
} & (ChangedDependencyReport | { readonly outcome?: never });

type Committed = Applied & {
  readonly kind: "Committed";
  readonly wake: "not_requested" | "delivered" | "failed";
};

export type AppendResult =
  | Committed
  | UnchangedDependency
  | {
      readonly kind: "Conflict";
      readonly seq: number;
      readonly latest: Task | null;
    }
  | {
      readonly kind: "Refused";
      readonly seq: number;
      readonly reason: Exclude<TaskRefusalReason, "conflict">;
      readonly dependency_error?: DependencyError;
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
    if (
      command?.kind !== "CreateTask" &&
      command?.kind !== "EditTask" &&
      command?.kind !== "AddDependency" &&
      command?.kind !== "RemoveDependency"
    )
      throw new Error("Unsupported Task command");
  } catch (cause) {
    return { kind: "Failed", stage: "command", cause };
  }
  const { actor, profile, generation, occurredAt } = envelope;
  const spans = appendObservations(observe);
  let written: ({ readonly kind: "applied" } & Applied) | UnchangedDependency;
  try {
    written = withWriter(store, (writer) => {
      const currentGeneration = generationOf(writer);
      const stale = generation !== currentGeneration;
      const [profileRow] = writer.all(
        "SELECT id FROM profiles WHERE id = ?",
        profile,
      );
      const activeProfile = profileRow === undefined ? null : profile;
      const refuse = (reason: TaskRefusalReason, witness?: DependencyError) =>
        new Refusal(
          reason,
          currentGeneration,
          activeProfile,
          command,
          occurredAt,
          witness,
          stale,
        );

      const decision = spans.phase<
        | TaskDecision
        | DependencyResolution
        | {
            readonly kind: "refused";
            readonly reason: "stale_generation";
          }
      >(
        "domain",
        () => {
          if (stale)
            return { kind: "refused", reason: "stale_generation" } as const;
          const validTime = Schema.is(instantInput)(occurredAt);
          const dependency =
            command.kind === "AddDependency" ||
            command.kind === "RemoveDependency"
              ? decodeDependency(command)
              : undefined;
          if (dependency && (dependency._tag === "None" || !validTime))
            return { kind: "refused", reason: "validation" } as const;
          if (activeProfile === null)
            return { kind: "refused", reason: "profile_mismatch" } as const;
          if (dependency?._tag === "Some")
            return spans.phase(
              "graph",
              () =>
                resolveDependency(
                  writer,
                  activeProfile,
                  occurredAt,
                  dependency.value,
                ),
              decisionOutcome,
            );
          if (!validTime)
            return { kind: "refused", reason: "validation" } as const;
          if (command.kind === "CreateTask" || command.kind === "EditTask")
            return resolveTask(writer, activeProfile, occurredAt, command);
          throw new Error("Dependency command was not decoded");
        },
        decisionOutcome,
      );
      if (decision.kind === "refused")
        throw refuse(
          decision.reason,
          "witness" in decision ? decision.witness : undefined,
        );
      if (decision.kind === "Unchanged") return decision;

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
          if ("dependency" in decision) {
            const { edge, report } = decision.dependency;
            projectDependency(writer, report.outcome, edge);
          }
          return true;
        },
        (applied) => (applied ? "completed" : "conflicted"),
      );
      if (!applied) throw refuse("conflict");
      const result = { kind: "applied", seq, task } as const;
      return "dependency" in decision
        ? { ...result, ...decision.dependency.report }
        : result;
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
          return {
            kind: "Refused",
            seq,
            reason: cause.reason,
            ...(cause.witness ? { dependency_error: cause.witness } : {}),
          };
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

  if (written.kind === "Unchanged") return written;
  if (!wake) return { ...written, kind: "Committed", wake: "not_requested" };
  try {
    await wake();
    return { ...written, kind: "Committed", wake: "delivered" };
  } catch {
    return { ...written, kind: "Committed", wake: "failed" };
  }
}
