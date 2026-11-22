import { isDeepStrictEqual } from "node:util";
import type { ProfileId, RevertTask, Task, TaskId } from "@todo/domain";
import { Event, liveTask } from "@todo/domain/history";
import { Schema } from "effect";
import { type AuthorityOptions, instant } from "../authority/model.ts";
import { authorizationSpans } from "../authority/resolve.ts";
import {
  authorizeTaskReader,
  authorizeTaskWriter,
} from "../authority/task-write.ts";
import { projectDependency } from "../projection/dependencies.ts";
import { projectSeries } from "../projection/series.ts";
import { externalIdInUse, readTask, updateTask } from "../projection/tasks.ts";
import { historyEntry, taskHistoryEntry } from "../queries/task-history.ts";
import { generationOf, readPublicPosition } from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { resolveInverse } from "./inverse.ts";
import { record } from "./log.ts";
import { commitMove, moveDeparture } from "./move.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { publishTaskCommit } from "./publication.ts";
import { boundedReceived } from "./rejection.ts";
import { taskDefinitions } from "./resolve-metadata.ts";
import { advanceTask } from "./task-version.ts";
import type { TransferTarget } from "./transfer.ts";
import { recordMutationRefusal } from "./transfer-refusal.ts";

type Move = Extract<
  typeof Event.Type,
  { kind: "TaskMovedOut" | "TaskMovedIn" }
>;

function movePair(reader: ReadLease, event: Move, seq: number, task: TaskId) {
  if (event.task.id !== task) return null;
  const opposite = historyEntry(
    reader,
    event.kind === "TaskMovedOut" ? seq + 1 : seq - 1,
  );
  if (opposite?.outcome !== "committed" || opposite.profile === null)
    return null;
  const other = opposite.event;
  if (other.kind !== "TaskMovedOut" && other.kind !== "TaskMovedIn")
    return null;
  if (
    other.kind === event.kind ||
    event.move_id !== other.move_id ||
    other.task.id !== task ||
    other.task.profile_id !== opposite.profile ||
    other.task.profile_id === event.task.profile_id
  )
    return null;
  return event.kind === "TaskMovedOut"
    ? { departure: event.task, arrival: other.task }
    : { departure: other.task, arrival: event.task };
}

export async function appendRevert(
  store: Store,
  target: TransferTarget,
  input: typeof RevertTask.Type,
  options: AuthorityOptions,
  observe?: AppendObserver,
  wake?: () => void,
) {
  const now = options.now ?? Date.now;
  const time = instant(now());
  const authSpans = authorizationSpans(options.observe);
  const spans = appendObservations(observe);
  const { task, profile, credential, generation } = target;
  const result = (() => {
    try {
      return withWriter(store, (writer) => {
        const authorize = (
          profile: ProfileId,
          action: "mutate" | "authenticate" = "mutate",
        ) =>
          authorizeTaskWriter(
            writer,
            credential,
            profile,
            now(),
            authSpans.collect,
            action,
          );
        // Candidate 15 reads before it writes (commands.ts:1927, readState): a
        // credential that cannot read the Profile is refused as `read`.
        const read = authorizeTaskReader(
          writer,
          credential,
          profile,
          now(),
          authSpans.collect,
        );
        if (read.kind !== "allowed") return read;
        const entry = taskHistoryEntry(writer, profile, task, input.seq);
        const event = entry?.event;
        const moved =
          entry?.outcome === "committed" &&
          (event?.kind === "TaskMovedOut" || event?.kind === "TaskMovedIn") &&
          event.task.profile_id === profile
            ? movePair(writer, event, entry.seq, task)
            : null;
        // A moved pair authenticates its departure, then its arrival, as
        // `authenticate` (commands.ts:1989-1998); any other Revert is a `mutate`.
        const leaving = moved
          ? authorize(moved.departure.profile_id, "authenticate")
          : undefined;
        if (leaving !== undefined && leaving.kind !== "allowed") return leaving;
        const source = moved
          ? authorize(moved.arrival.profile_id, "authenticate")
          : authorize(profile);
        if (source.kind !== "allowed") return source;
        if (generationOf(writer) !== generation)
          return {
            kind: "Refused",
            reason: "stale_generation",
            seq: null,
          } as const;
        const attempt = {
          kind: "TaskReverted",
          occurred_at: time,
          task_id: task,
        } as const;
        const reject = (
          reason: string,
          subject = profile,
          received: Parameters<typeof boundedReceived>[0] = attempt,
        ) =>
          recordMutationRefusal(
            writer,
            {
              actor: source.actor,
              profile: subject,
              task,
              version: input.from_version,
              time,
            },
            "TaskReverted",
            reason,
            boundedReceived(received),
          );
        const invalid = (message: string) => {
          reject(message);
          return { kind: "invalid", message } as const;
        };
        if (event?.kind === "TaskHistoryRedacted") {
          reject("task_purged", profile, {
            ...attempt,
            original_seq: input.seq,
          });
          return { kind: "invalid", message: "task_purged" } as const;
        }
        const current = (inProfile: ProfileId) => {
          const before = readTask(writer, inProfile, task);
          if (!before) {
            reject("profile_mismatch", inProfile);
            return { kind: "missing_task" } as const;
          }
          if (before.version !== input.from_version) {
            reject("conflict", inProfile);
            return { kind: "conflict", latest: before } as const;
          }
          return { kind: "current", before } as const;
        };
        if (
          entry?.outcome === "committed" &&
          (event?.kind === "TaskMovedOut" || event?.kind === "TaskMovedIn")
        ) {
          // Both Profiles of the pair were authorized above; an entry that is not a
          // valid pair was authorized as an ordinary Revert and is invalid here.
          if (!moved) return invalid("invalid_revert");
          const { departure, arrival } = moved;
          const state = current(arrival.profile_id);
          if (state.kind !== "current") return state;
          const { before } = state;
          if (!isDeepStrictEqual(before, liveTask(arrival))) {
            reject("conflict", arrival.profile_id);
            return { kind: "conflict", latest: before } as const;
          }
          if (before.version === Number.MAX_SAFE_INTEGER)
            return invalid("validation");
          const after: Task = {
            ...liveTask(departure),
            version: advanceTask(before, time).version,
            updated_at: time,
          };
          if (externalIdInUse(writer, after)) {
            recordMutationRefusal(
              writer,
              {
                actor: source.actor,
                profile: arrival.profile_id,
                task,
                version: before.version,
                time,
              },
              "TaskMovedOut",
              "external_id_conflict",
              boundedReceived(moveDeparture(before, time, input.seq)),
            );
            return {
              kind: "invalid",
              message: "external_id_conflict",
            } as const;
          }
          if (!taskDefinitions(writer, after)) return invalid("validation");
          return commitMove(writer, {
            actor: source.actor,
            before,
            after,
            time,
            original_seq: input.seq,
            spans,
          });
        }
        const state = current(profile);
        if (state.kind !== "current") return state;
        const { before } = state;
        if (entry?.outcome !== "committed" || !Schema.is(Event)(event))
          return invalid("invalid_revert");

        const inverse = spans.phase(
          "domain",
          () => resolveInverse(writer, profile, event, input.seq, before, time),
          ({ kind }) =>
            kind === "valid"
              ? "completed"
              : kind === "conflict"
                ? "conflicted"
                : "refused",
        );
        if (inverse.kind === "conflict") {
          reject("conflict", profile, { ...attempt, original_seq: input.seq });
          return { kind: "conflict", latest: before } as const;
        }
        if (inverse.kind === "invalid") return invalid(inverse.message);
        if (inverse.kind === "dependency_refused") {
          const dependency_error = { ...inverse.error, generated_at: time };
          reject(inverse.error.code, profile, {
            ...attempt,
            original_seq: input.seq,
          });
          return { kind: "dependency_refused", dependency_error } as const;
        }
        return spans.phase(
          "projection",
          () => {
            for (const edge of inverse.event.dependencies.removed)
              projectDependency(writer, "removed", edge);
            for (const { before, after } of [
              ...inverse.changes,
              ...inverse.neighbors,
            ])
              updateTask(writer, before, after);
            for (const series of inverse.event.series) {
              if (!projectSeries(writer, profile, series))
                throw new Error("Series changed during Revert");
            }
            for (const edge of inverse.event.dependencies.added)
              projectDependency(writer, "added", edge);
            const [first] = inverse.changes;
            const seq = record(writer, source.actor, {
              outcome: "committed",
              profile,
              fromVersion: first?.before.version ?? null,
              toVersion: first?.after.version ?? null,
              event: inverse.event,
            });
            return {
              kind: "committed",
              task: inverse.task,
              position: readPublicPosition(writer, seq),
              profiles: [profile],
            } as const;
          },
          () => "completed",
        );
      });
    } finally {
      authSpans.deliver();
      spans.deliver();
    }
  })();
  if (result.kind !== "committed" || !wake) return result;
  const second = result.profiles.find((other) => other !== profile);
  const published = await publishTaskCommit(
    store,
    profile,
    generation,
    { credential, now, observe: options.observe },
    wake,
    second,
  );
  return published.kind === "publish" ? result : published;
}
