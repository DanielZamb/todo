import {
  type DeleteReport,
  type DependencyRefusal,
  type DependencyWarning,
  Instant,
  ProfileId,
  type Task,
  type TaskInputRefusal,
  type TaskWriteCommand,
  type TaskWriteResult,
} from "@todo/domain";
import { Schema } from "effect";
import type { AuthorityOptions, AuthRefusal } from "../authority/model.ts";
import { hasProfileId } from "../authority/profiles.ts";
import { auditReadRefusal, authorizationSpans } from "../authority/resolve.ts";
import {
  authorizeTaskWriter,
  taskWriteAuthority,
} from "../authority/task-write.ts";
import { projectDependency } from "../projection/dependencies.ts";
import { projectSeries } from "../projection/series.ts";
import { seriesChanges } from "../projection/series-facts.ts";
import { projectDefinitions } from "../projection/task-definitions.ts";
import {
  insertTask,
  readTask,
  readVisibleTask,
  updateTask,
} from "../projection/tasks.ts";
import {
  Generation,
  generationOf,
  type PublicPosition,
  readPublicPosition,
} from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import {
  type DependencyCommand,
  decodeDependency,
  instantInput,
  type TaskCommand,
} from "./command.ts";
import type {
  DependencyError,
  TaskRefusalFact,
  TaskRefusalReason,
} from "./facts.ts";
import { record } from "./log.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { Refusal } from "./rejection.ts";
import { resolveTask, type TaskDecision } from "./resolve.ts";
import { type DeleteDecision, resolveDelete } from "./resolve-delete.ts";
import {
  type ChangedDependencyReport,
  type DependencyResolution,
  resolveDependency,
  type UnchangedDependency,
} from "./resolve-dependency.ts";
import {
  resolveTransition,
  type TransitionDecision,
} from "./resolve-transition.ts";

const readActor = Schema.decodeUnknownSync(Schema.NonEmptyString);
const readEnvelope = Schema.decodeUnknownSync(
  Schema.Struct({
    profile: ProfileId,
    generation: Generation,
    occurredAt: Instant,
  }),
);

function decisionOutcome(
  decision:
    | { readonly kind: "refused"; readonly reason: string }
    | { readonly kind: "accepted" | "Unchanged" | "Preview" },
) {
  if (decision.kind !== "refused") return "completed";
  return decision.reason === "conflict" ? "conflicted" : "refused";
}

export interface AppendInput {
  readonly actor: string;
  /** Profile supplied by a trusted Store caller. */
  readonly profile: ProfileId;
  readonly generation: number;
  readonly occurredAt: Instant;
  readonly command: TaskCommand;
  readonly observe?: AppendObserver;
  readonly includeOperationPosition?: true;
}

type Applied = {
  readonly seq: number;
  readonly task: Task;
  readonly dependency_warnings?: readonly DependencyWarning[];
} & (
  | (ChangedDependencyReport & { readonly dry_run?: never })
  | (DeleteReport & { readonly dry_run: false; readonly outcome?: never })
  | { readonly outcome?: never; readonly dry_run?: never }
);

type Committed = Applied & {
  readonly kind: "Committed";
  readonly wake: "not_requested" | "delivered" | "failed";
};

type DependencyAppendResult =
  | (Omit<Committed, keyof ChangedDependencyReport | "dry_run"> &
      ChangedDependencyReport)
  | UnchangedDependency
  | {
      readonly kind: "Conflict";
      readonly seq: number;
      readonly latest: Task | null;
    }
  | {
      readonly kind: "Refused";
      readonly seq: number;
      readonly reason: TaskInputRefusal | DependencyRefusal["code"];
      readonly dependency_error?: DependencyRefusal & {
        readonly generated_at: Instant;
      };
    }
  | {
      readonly kind: "Failed";
      readonly stage: "command" | "write" | "refusal";
      readonly cause: unknown;
    };

export type AppendResult = TaskWriteResult | DependencyAppendResult;

type RefusedWrite = {
  readonly kind: "Refused";
  readonly seq: number | null;
  readonly reason: Exclude<TaskRefusalReason, "conflict">;
  readonly dependency_error?: DependencyError;
  readonly message?: string;
};

type StoreAppendResult = AppendResult | RefusedWrite;
type Positioned<A> = A extends { readonly kind: "Committed" }
  ? A & { readonly position: PublicPosition }
  : A;
export type AuthorizedAppendInput = Omit<
  AppendInput,
  "actor" | "includeOperationPosition"
> & {
  readonly credential: string;
};
type RefusedAuthority =
  | AuthRefusal
  | { readonly kind: "profile_absent" }
  | { readonly kind: "profile_deleted" };
export type AuthorizedAppendResult =
  | Positioned<StoreAppendResult>
  | RefusedAuthority;
type BoundAuthority = {
  readonly credential: string;
  readonly now: () => number;
  readonly observe: AuthorityOptions["observe"];
};
type Preview = Extract<TaskWriteResult, { kind: "Preview" }>;
type Conflict = Extract<TaskWriteResult, { kind: "Conflict" }>;

/**
 * Commits one Task command or records its refusal. The server supplies the
 * authorized Profile and the Generation and Version the caller worked from.
 * The optional wake is a post-commit hint to the Patch reader.
 */
export function append(
  store: Store,
  input: AppendInput & {
    readonly includeOperationPosition: true;
    readonly command: TaskWriteCommand;
  },
  wake?: () => void | Promise<void>,
): Promise<Positioned<TaskWriteResult>>;
export function append(
  store: Store,
  input: AppendInput & { readonly command: TaskWriteCommand },
  wake?: () => void | Promise<void>,
): Promise<TaskWriteResult>;
export function append(
  store: Store,
  input: AppendInput & { readonly command: DependencyCommand },
  wake?: () => void | Promise<void>,
): Promise<DependencyAppendResult>;
export function append(
  store: Store,
  input: AppendInput,
  wake?: () => void | Promise<void>,
): Promise<AppendResult>;
export function append(
  store: Store,
  input: AppendInput,
  wake?: () => void | Promise<void>,
): Promise<StoreAppendResult> {
  return commitTask(store, input, { actor: input.actor }, wake);
}

export function appendAuthorized(
  store: Store,
  input: AuthorizedAppendInput,
  options: AuthorityOptions,
  wake?: () => void | Promise<void>,
): Promise<AuthorizedAppendResult> {
  return commitTask(
    store,
    input,
    {
      credential: input.credential,
      now: options.now ?? Date.now,
      observe: options.observe,
    },
    wake,
  );
}

function commitTask(
  store: Store,
  input: AppendInput,
  authority: { readonly actor: string },
  wake?: () => void | Promise<void>,
): Promise<StoreAppendResult>;
function commitTask(
  store: Store,
  input: AuthorizedAppendInput,
  authority: BoundAuthority,
  wake?: () => void | Promise<void>,
): Promise<AuthorizedAppendResult>;
async function commitTask(
  store: Store,
  input: AppendInput | AuthorizedAppendInput,
  authority: { readonly actor: string } | BoundAuthority,
  wake?: () => void | Promise<void>,
): Promise<StoreAppendResult | AuthorizedAppendResult> {
  const { command, observe } = input;
  let envelope: ReturnType<typeof readEnvelope>;
  try {
    envelope = readEnvelope(input);
    if ("actor" in authority) readActor(authority.actor);
    if (
      command?.kind !== "CreateTask" &&
      command?.kind !== "CreateSeries" &&
      command?.kind !== "EditSeries" &&
      command?.kind !== "SetRecurrence" &&
      command?.kind !== "SkipOccurrence" &&
      command?.kind !== "EditTask" &&
      command?.kind !== "TransitionTask" &&
      command?.kind !== "DeleteTask" &&
      command?.kind !== "AddDependency" &&
      command?.kind !== "RemoveDependency"
    )
      throw new Error("Unsupported Task command");
  } catch (cause) {
    return { kind: "Failed", stage: "command", cause };
  }
  const { profile, generation, occurredAt } = envelope;
  const spans = appendObservations(observe);
  const authSpans = authorizationSpans(
    "observe" in authority ? authority.observe : undefined,
  );
  const authorize = (writer: WriteLease) =>
    "actor" in authority
      ? ({
          kind: "allowed",
          actor: authority.actor,
          profile: hasProfileId(writer, profile) ? profile : null,
        } as const)
      : authorizeTaskWriter(
          writer,
          authority.credential,
          profile,
          authority.now(),
          authSpans.collect,
        );
  const preview = command.kind === "DeleteTask" && command.dry_run === true;
  let written:
    | ({
        readonly kind: "applied";
        readonly position?: PublicPosition;
      } & Applied)
    | UnchangedDependency
    | Preview
    | Conflict
    | RefusedWrite
    | RefusedAuthority;
  try {
    written = withWriter(store, (writer) => {
      const access = authorize(writer);
      if (access.kind !== "allowed") return access;
      const { actor, profile: activeProfile } = access;
      const currentGeneration = generationOf(writer);
      const stale = generation !== currentGeneration;
      const refuse = (
        reason: TaskRefusalReason,
        witness?: DependencyError,
        message?: string,
        fact?: TaskRefusalFact,
      ) =>
        new Refusal(
          reason,
          currentGeneration,
          activeProfile,
          command,
          occurredAt,
          witness,
          stale,
          message,
          fact,
        );

      const decision = spans.phase<
        | TaskDecision
        | DependencyResolution
        | TransitionDecision
        | DeleteDecision
        | {
            readonly kind: "refused";
            readonly reason: "stale_generation" | "profile_mismatch";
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
          if (
            command.kind === "CreateTask" ||
            command.kind === "EditTask" ||
            command.kind === "CreateSeries" ||
            command.kind === "EditSeries" ||
            command.kind === "SetRecurrence"
          )
            return resolveTask(
              writer,
              activeProfile,
              occurredAt,
              command,
              spans,
            );
          if (
            command.kind === "TransitionTask" ||
            command.kind === "SkipOccurrence"
          )
            return resolveTransition(
              writer,
              activeProfile,
              occurredAt,
              command,
              spans,
            );
          if (command.kind === "DeleteTask")
            return resolveDelete(
              writer,
              activeProfile,
              occurredAt,
              command,
              spans,
            );
          throw new Error("Dependency command was not decoded");
        },
        decisionOutcome,
      );
      if (decision.kind === "refused") {
        const witness = "witness" in decision ? decision.witness : undefined;
        if (preview) {
          if (decision.reason === "conflict") {
            return {
              kind: "Conflict",
              seq: null,
              latest: readVisibleTask(writer, profile, command.id),
            } as const;
          }
          return {
            kind: "Refused",
            seq: null,
            reason: decision.reason,
            ...(witness ? { dependency_error: witness } : {}),
          } as const;
        }
        throw refuse(
          decision.reason,
          witness,
          "message" in decision ? decision.message : undefined,
          "received" in decision ? decision.received : undefined,
        );
      }
      if (decision.kind === "Unchanged" || decision.kind === "Preview")
        return decision;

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
          if ("newDefinitions" in decision)
            projectDefinitions(writer, decision.newDefinitions);
          if (before) updateTask(writer, before, task);
          else if (!insertTask(writer, task)) return false;
          if (event.kind === "TaskCreated" || event.kind === "TaskEdited") {
            for (const change of seriesChanges(event))
              if (!projectSeries(writer, profile, change)) return false;
          }
          if (
            event.kind === "TaskCompleted" ||
            event.kind === "TaskCancelled"
          ) {
            for (const {
              entity_version: _entity,
              row_version: version,
              ...next
            } of event.next_occurrences)
              if (!insertTask(writer, { ...next, version })) return false;
          }
          if (event.kind === "TaskCreated" && event.entity_version === 2) {
            for (const edge of event.dependencies.added)
              projectDependency(writer, "added", edge);
          }
          if ("dependency" in decision) {
            const { edge, report } = decision.dependency;
            projectDependency(writer, report.outcome, edge);
          }
          if ("deletion" in decision) {
            for (const edge of decision.deletion.report.removed_dependencies)
              projectDependency(writer, "removed", edge);
            for (const { before, after } of decision.deletion.neighbors)
              updateTask(writer, before, after);
          }
          return true;
        },
        (applied) => (applied ? "completed" : "conflicted"),
      );
      if (!applied) throw refuse("conflict");
      const includePosition =
        "credential" in authority ||
        ("includeOperationPosition" in input &&
          input.includeOperationPosition === true);
      const result = {
        kind: "applied",
        seq,
        task,
        ...(includePosition
          ? { position: readPublicPosition(writer, seq) }
          : {}),
      } as const;
      if ("dependency" in decision)
        return { ...result, ...decision.dependency.report };
      if ("deletion" in decision)
        return {
          ...result,
          ...decision.deletion.report,
          dry_run: false as const,
        };
      if ("dependency_warnings" in decision)
        return { ...result, dependency_warnings: decision.dependency_warnings };
      return result;
    });
  } catch (cause) {
    if (!(cause instanceof Refusal))
      return { kind: "Failed", stage: "write", cause };
    try {
      return withWriter(store, (writer): AuthorizedAppendResult => {
        const access = authorize(writer);
        if (access.kind !== "allowed") return access;
        if (generationOf(writer) !== cause.generation)
          throw new Error("Generation changed before refusal persistence");
        const seq = record(writer, access.actor, {
          outcome: "rejected",
          refusal: cause,
        });
        if (cause.reason !== "conflict")
          return {
            kind: "Refused",
            seq,
            reason: cause.reason,
            ...(cause.witness ? { dependency_error: cause.witness } : {}),
            ...(cause.responseMessage === undefined
              ? {}
              : { message: cause.responseMessage }),
          };
        const id =
          command.kind === "CreateTask" || command.kind === "CreateSeries"
            ? null
            : cause.event.task_id;
        const latest =
          id === null
            ? null
            : (command.kind === "EditSeries" ||
                command.kind === "SkipOccurrence"
                ? readTask
                : readVisibleTask)(writer, profile, id);
        return {
          kind: "Conflict",
          seq,
          latest,
        };
      });
    } catch (refusalCause) {
      return { kind: "Failed", stage: "refusal", cause: refusalCause };
    }
  } finally {
    spans.deliver();
    authSpans.deliver();
  }

  if (written.kind !== "applied") return written;
  if (!wake) return { ...written, kind: "Committed", wake: "not_requested" };
  let delivery: Committed["wake"];
  try {
    await wake();
    delivery = "delivered";
  } catch {
    delivery = "failed";
  }
  if ("credential" in authority) {
    try {
      const time = authority.now();
      const { value: access, marker } = store.readCut((reader) =>
        taskWriteAuthority(
          reader,
          authority.credential,
          profile,
          time,
          authSpans.collect,
        ),
      );
      if (access.kind === "denied") {
        auditReadRefusal(
          store,
          { action: "mutate", actor: access.actor, profile, time },
          access.refusal,
        );
        return access.refusal;
      }
      if (access.kind !== "allowed") return access;
      if (marker.generation !== generation)
        return { kind: "Refused", reason: "stale_generation", seq: null };
    } catch (cause) {
      return { kind: "Failed", stage: "write", cause };
    } finally {
      authSpans.deliver();
    }
  }
  return { ...written, kind: "Committed", wake: delivery };
}
