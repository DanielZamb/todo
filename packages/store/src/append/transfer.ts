import {
  inputLimits,
  legacySeriesPrefix,
  type MoveTask,
  type ProfileId,
  type Task,
  TaskId,
  Version,
} from "@todo/domain";
import type { AuthorityOptions } from "../authority/model.ts";
import { instant } from "../authority/model.ts";
import { classifyProfile } from "../authority/profiles.ts";
import { authorizationSpans } from "../authority/resolve.ts";
import { authorizeTaskWriter } from "../authority/task-write.ts";
import { seriesForTask } from "../projection/series.ts";
import { projectDefinitions } from "../projection/task-definitions.ts";
import {
  externalIdInUse,
  insertTask,
  readTask,
  taskIdInUse,
} from "../projection/tasks.ts";
import { generationOf, readPublicPosition } from "../sqlite/generation.ts";
import { attachmentFilesOf, type Store, withWriter } from "../sqlite/store.ts";
import { copyAttachments } from "./copy-attachments.ts";
import { taskCreated } from "./facts.ts";
import { record } from "./log.ts";
import { commitMove, moveDeparture } from "./move.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { publishTaskCommit } from "./publication.ts";
import { boundedReceived } from "./rejection.ts";
import { resolveMetadata, taskDefinitions } from "./resolve-metadata.ts";
import { advanceTask } from "./task-version.ts";
import { recordMutationRefusal } from "./transfer-refusal.ts";

export type TransferTarget = {
  readonly credential: string;
  readonly generation: number;
  readonly profile: ProfileId;
  readonly task: TaskId;
};

export async function appendTransfer(
  store: Store,
  target: TransferTarget,
  operation: "move" | "copy",
  input: typeof MoveTask.Type,
  options: AuthorityOptions,
  observe?: AppendObserver,
  wake?: () => void,
) {
  const now = options.now ?? Date.now;
  const time = instant(now());
  const destination = input.destination_profile;
  const authSpans = authorizationSpans(options.observe);
  const spans = appendObservations(observe);
  const created: (() => void)[] = [];
  const result = (() => {
    try {
      return withWriter(store, (writer) => {
        const authorize = (profile: ProfileId) =>
          authorizeTaskWriter(
            writer,
            target.credential,
            profile,
            now(),
            authSpans.collect,
            "authenticate",
          );
        const source = authorize(target.profile);
        if (source.kind !== "allowed") return source;
        const access = authorize(destination);
        if (access.kind === "auth_refused" || access.kind === "profile_deleted")
          return access;
        const subject = {
          actor: source.actor,
          profile: source.profile,
          task: target.task,
          version: input.from_version,
          time,
        };
        const kind = operation === "move" ? "TaskMovedOut" : "TaskCreated";
        const attempt = { kind, occurred_at: time, task_id: target.task };
        const reject = (
          reason: string,
          received: Parameters<typeof boundedReceived>[0] = attempt,
        ) =>
          recordMutationRefusal(
            writer,
            subject,
            kind,
            reason,
            boundedReceived(received),
          );

        const decision = spans.phase(
          "domain",
          () => {
            if (generationOf(writer) !== target.generation)
              return {
                kind: "Refused",
                reason: "stale_generation",
                seq: null,
              } as const;
            const before = readTask(writer, target.profile, target.task);
            if (!before) {
              reject("profile_mismatch");
              return { kind: "missing_task" } as const;
            }
            if (before.version !== input.from_version) {
              reject("conflict");
              return { kind: "conflict", latest: before } as const;
            }
            const invalid = (message?: string) => {
              reject(
                "validation",
                operation === "move"
                  ? moveDeparture(before, time, null)
                  : {
                      ...attempt,
                      ...(message === undefined ? {} : { message }),
                    },
              );
              return {
                kind: "invalid",
                message: message ?? "validation",
              } as const;
            };
            if (operation === "copy" && destination === target.profile)
              return invalid("Copy needs a different Profile.");
            if (
              before.deleted_at !== null ||
              destination === target.profile ||
              access.kind !== "allowed"
            )
              return invalid();
            if (
              operation === "move" &&
              before.version === Number.MAX_SAFE_INTEGER
            )
              return invalid();
            if (
              operation === "copy" &&
              (before.tags.length > inputLimits.tagsPerTask ||
                (before.attachments?.length ?? 0) >
                  inputLimits.attachmentsPerTask)
            )
              return invalid();
            const previous = taskDefinitions(writer, before);
            if (!previous) return invalid();
            const draft: Task = {
              ...(operation === "move"
                ? advanceTask(before, time)
                : {
                    ...before,
                    id: TaskId.make(crypto.randomUUID()),
                    version: Version.make(1),
                    updated_at: time,
                    external_id: null,
                  }),
              profile_id: destination,
              project_id: null,
              tags: [],
              occurrence: null,
              ...(operation === "copy" ||
              seriesForTask(writer, before)?.id ===
                legacySeriesPrefix + before.id
                ? { legacy_series_detached: true as const }
                : {}),
            };
            if (externalIdInUse(writer, draft) && draft.external_id != null) {
              const profile = classifyProfile(writer, destination);
              if (profile.kind !== "present") return invalid();
              const name = profile.profile.name;
              const display = name.charAt(0).toUpperCase() + name.slice(1);
              reject("external_id_conflict", moveDeparture(before, time, null));
              return {
                kind: "external_collision",
                message: `${JSON.stringify(display)} already has a Task with external id ${JSON.stringify(draft.external_id)}. Choose another Profile.`,
                details: {
                  external_id: draft.external_id,
                  profile_id: destination,
                },
              } as const;
            }
            const resolved = resolveMetadata(
              writer,
              draft,
              {
                project_name: previous.project?.name ?? "",
                tag_names: previous.tags.map(({ name }) => name),
              },
              time,
            );
            if (resolved.kind !== "resolved") return invalid();
            if (operation === "copy" && taskIdInUse(writer, draft.id)) {
              reject("conflict");
              return { kind: "conflict", latest: before } as const;
            }
            return {
              ...resolved,
              before,
              sourceName: classifyProfile(writer, source.profile),
            };
          },
          ({ kind }) =>
            kind === "resolved"
              ? "completed"
              : kind === "conflict"
                ? "conflicted"
                : "refused",
        );
        if (decision.kind !== "resolved") return decision;
        const { before, task, definitions, added } = decision;
        if (operation === "move")
          return commitMove(writer, {
            actor: source.actor,
            before,
            after: task,
            time,
            original_seq: null,
            definitions,
            addedDefinitions: added,
            spans,
          });
        const attachments = copyAttachments(
          attachmentFilesOf(store),
          before,
          task,
          created,
        );
        const copy =
          attachments === undefined ? task : { ...task, attachments };
        return spans.phase(
          "projection",
          () => {
            projectDefinitions(writer, added);
            if (!insertTask(writer, copy))
              throw new Error("Copy Task id already exists");
            const seq = record(writer, source.actor, {
              outcome: "committed",
              profile: destination,
              fromVersion: null,
              toVersion: copy.version,
              event: {
                ...taskCreated(copy, definitions, []),
                occurred_at: time,
                copied_from: {
                  profile_id: source.profile,
                  profile_name:
                    decision.sourceName.kind === "present"
                      ? decision.sourceName.profile.name
                      : source.profile,
                  source_task_id: before.id,
                },
              },
            });
            return {
              kind: "committed",
              task: copy,
              position: readPublicPosition(writer, seq),
            } as const;
          },
          () => "completed",
        );
      });
    } catch (cause) {
      const failures = [cause];
      for (const remove of created) {
        try {
          remove();
        } catch (failure) {
          failures.push(failure);
        }
      }
      if (failures.length > 1)
        throw new AggregateError(
          failures,
          "Copy and Attachment cleanup failed",
        );
      throw cause;
    } finally {
      spans.deliver();
      authSpans.deliver();
    }
  })();
  if (result.kind !== "committed" || !wake) return result;
  const published = await publishTaskCommit(
    store,
    target.profile,
    target.generation,
    { credential: target.credential, now, observe: options.observe },
    wake,
    destination,
  );
  return published.kind === "publish" ? result : published;
}
