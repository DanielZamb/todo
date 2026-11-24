import {
  type ImportCancellation,
  type Instant,
  transitionTask,
} from "@todo/domain";
import { readVisibleTask } from "../projection/tasks.ts";
import { readPublicPosition } from "../sqlite/generation.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import { applyTaskCommand } from "./append.ts";
import { ImportRefusal, rejectImport } from "./import-refusal.ts";
import type { ImportActor } from "./import-writer.ts";
import type { AppendObservations } from "./observations.ts";
import { Refusal } from "./rejection.ts";

export function cancelMissingImport(
  writer: WriteLease,
  access: ImportActor,
  candidate: ImportCancellation,
  seen: ReadonlySet<string>,
  generation: number,
  occurredAt: Instant,
  spans: AppendObservations,
) {
  const { profile, actor } = access;
  const { task_id, external_id, from_version } = candidate;
  const action = "cancel";
  const base = { ...candidate, changed_fields: ["status"] };
  const event = {
    kind: "TaskCancelled",
    task_id,
    occurred_at: occurredAt,
  } as const;
  const task = readVisibleTask(writer, profile, task_id);
  const matches = task?.external_id === external_id;
  const current_version = matches ? task.version : null;

  // Expected refusal paths change no projection. Their received facts follow finishTask.
  const refuse = (reason: string, attempted: boolean) => {
    const error = {
      exit: reason === "conflict" ? 4 : 2,
      code: reason === "conflict" ? "occ_conflict" : reason,
      message: "Cancellation rejected. Preview again.",
      details: { current_version },
    } as const;
    rejectImport(
      writer,
      access,
      new ImportRefusal(reason, error),
      {
        ...event,
        ...(attempted
          ? {
              actor: actor.id,
              profile,
              from_version,
              action,
              next_task_id: crypto.randomUUID(),
              next_occurrence_id: crypto.randomUUID(),
            }
          : {}),
      },
      from_version,
    );
    return { ...base, outcome: "rejected", error } as const;
  };

  if (!matches || seen.has(external_id))
    return { row: refuse("conflict", false) };
  if (task.version !== from_version) return { row: refuse("conflict", true) };
  try {
    return transitionTask(task_id, { from_version, action }, (command) => {
      const result = applyTaskCommand(writer, {
        actor,
        profile,
        activeProfile: profile,
        generation,
        occurredAt,
        command,
        spans,
        includePosition: false,
      });
      if (result.kind !== "applied")
        throw new Error("Import cancellation did not produce a change");
      return {
        row: { ...base, outcome: "updated" } as const,
        position: readPublicPosition(writer, result.seq),
      };
    });
  } catch (cause) {
    if (cause instanceof Refusal && cause.reason === "validation")
      return { row: refuse(cause.reason, true) };
    throw cause;
  }
}
