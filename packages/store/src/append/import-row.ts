import type { ImportItem, planImport } from "@todo/domain";
import {
  createTask,
  editTask,
  type Instant,
  importChanges,
  inputLimits,
  type TagId,
  type Task,
  transitionTask,
} from "@todo/domain";
import { readBlockerDependencies } from "../projection/dependencies.ts";
import { readTags } from "../projection/task-definitions.ts";
import { readTask, readTaskByExternalId } from "../projection/tasks.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import { applyTaskCommand } from "./append.ts";
import {
  appendAttachmentReferences,
  missingAttachmentReferences,
} from "./attachment-references.ts";
import type { TaskCommand } from "./command.ts";
import { itemRefusal } from "./import-refusal.ts";
import type { ImportActor } from "./import-writer.ts";
import { validAttachmentReference } from "./initial-attachments.ts";
import type { AppendObservations } from "./observations.ts";
import { Refusal } from "./rejection.ts";
import { taskDefinitions } from "./resolve-metadata.ts";

type Plan = ReturnType<typeof planImport>;
export type PlannedImportItem = Plan["order"][number];

export function applyImportRow(
  writer: WriteLease,
  access: ImportActor,
  planned: PlannedImportItem & { readonly item: ImportItem },
  plan: Plan,
  generation: number,
  clock: () => Instant,
  spans: AppendObservations,
) {
  const { item, before, external_id, index } = planned;
  const { profile, actor } = access;
  const linked = readTaskByExternalId(writer, profile, external_id);
  const current = item.task_id
    ? readTask(writer, profile, item.task_id)
    : linked;
  const expected =
    item.from_version === undefined
      ? (before?.version ?? null)
      : item.from_version;
  const adopting =
    before !== null && before.external_id == null && item.task_id != null;
  if (current?.deleted_at != null)
    throw itemRefusal("task_deleted", current.version);
  if (
    (adopting && item.from_version == null) ||
    (current?.external_id != null && current.external_id !== external_id) ||
    (linked !== null && linked.id !== current?.id) ||
    (item.task_id !== undefined && item.task_id !== (current?.id ?? null)) ||
    (current?.version ?? null) !== expected ||
    current?.id !== before?.id
  ) {
    const latest = current ?? linked;
    throw itemRefusal("conflict", latest?.version ?? null, {
      adoption: adopting && latest?.external_id == null,
    });
  }
  const version = current?.version ?? null;
  const failure = plan.failures.get(index);
  if (failure)
    throw itemRefusal(failure.code, version, {
      message: failure.message,
      ...("witness" in failure && { witness: failure.witness }),
    });

  const blockers = item.depends_on?.map((external) => {
    const task = readTaskByExternalId(writer, profile, external);
    if (task?.deleted_at === null) return task.id;
    throw itemRefusal("invalid_args", version, {
      message:
        "A Dependency external id was not created or adopted successfully in this Profile. Fix its row, preview again and retry.",
    });
  });
  if (item.attachments && !item.attachments.every(validAttachmentReference))
    throw itemRefusal("invalid_attachment", version);

  const project = current
    ? taskDefinitions(writer, current)?.project
    : undefined;
  const tags = item.tag_names?.length ? readTags(writer, profile) : [];
  const tagByName = new Map(
    tags.map(({ id, name }) => [name, id] satisfies [string, TagId]),
  );
  const { changes, changedFields } = importChanges(
    item,
    current,
    project?.name ?? "",
    (name) => tagByName.get(name),
  );
  let seq: number | undefined;
  function apply(command: TaskCommand) {
    const result = applyTaskCommand(writer, {
      actor,
      activeProfile: profile,
      profile,
      generation,
      occurredAt: clock(),
      command,
      spans,
      includePosition: false,
    });
    if (result.kind !== "applied")
      throw new Error("Import command did not produce a change");
    seq = result.seq;
    return result.task;
  }

  let task: Task;
  if (current === null) {
    if (!item.title) throw itemRefusal("title_required", null);
    const id = plan.ids.get(index);
    if (!id) throw new Error("Missing planned Import Task id");
    task = createTask(
      id,
      {
        source: "import",
        ...changes,
        title: item.title,
        ...(item.attachments === undefined
          ? {}
          : { attachments: item.attachments }),
        ...(blockers === undefined ? {} : { depends_on: blockers }),
      },
      apply,
    );
    if (item.attachments?.length) changedFields.push("attachments");
    if (blockers?.length) changedFields.push("depends_on");
  } else {
    task = changedFields.length
      ? editTask(current.id, { from_version: current.version, changes }, apply)
      : current;
    if (item.attachments?.length) {
      const missing = missingAttachmentReferences(task, item.attachments);
      if (missing.length) {
        if (
          (task.attachments?.length ?? 0) + missing.length >
          inputLimits.attachmentsPerTask
        )
          throw itemRefusal("invalid_attachment", version);
        const added = appendAttachmentReferences(
          writer,
          access,
          task,
          missing,
          clock,
        );
        task = added.task;
        seq = added.seq ?? seq;
        changedFields.push("attachments");
      }
    }
    if (blockers !== undefined) {
      if (
        item.status !== undefined &&
        item.status !== task.status &&
        needsReopen(task, item.status)
      ) {
        task = transitionTask(
          task.id,
          { from_version: task.version, action: "reopen" },
          apply,
        );
        changedFields.push("status");
      }
      const previous = readBlockerDependencies(writer, profile, task.id).map(
        ({ blocker_id }) => blocker_id,
      );
      const removed =
        plan.dependsOn === "add"
          ? []
          : previous.filter((id) => !blockers.includes(id));
      const added = blockers.filter((id) => !previous.includes(id));
      if (removed.length || added.length) changedFields.push("depends_on");
      for (const blocker_id of removed) {
        task = apply({
          kind: "RemoveDependency",
          dependent_id: task.id,
          blocker_id,
          expectedVersion: task.version,
        });
      }
      for (const blocker_id of added) {
        try {
          task = apply({
            kind: "AddDependency",
            dependent_id: task.id,
            blocker_id,
            expectedVersion: task.version,
          });
        } catch (error) {
          if (error instanceof Refusal && !error.witness)
            throw itemRefusal(error.reason, version, {
              message:
                "Dependency change rejected. Fix this item and import again.",
            });
          throw error;
        }
      }
    }
  }
  if (item.status !== undefined && item.status !== task.status) {
    changedFields.push("status");
    if (needsReopen(task, item.status))
      task = transitionTask(
        task.id,
        { from_version: task.version, action: "reopen" },
        apply,
      );
    if (item.status !== "open")
      task = transitionTask(
        task.id,
        {
          from_version: task.version,
          action: item.status === "done" ? "complete" : "cancel",
        },
        apply,
      );
  }
  return { task, seq, changedFields };
}

function needsReopen(task: Task, status: ImportItem["status"]) {
  return (
    task.status === "done" ||
    task.status === "cancelled" ||
    (task.status === "snoozed" && status === "open")
  );
}
