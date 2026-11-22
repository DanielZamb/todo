import {
  type AttachManyReport,
  type AttachManyRow,
  exitStatus,
} from "@todo/contract";
import type { Authority } from "@todo/store";
import { missingTask } from "./errors.ts";

type Batch = Extract<
  Awaited<ReturnType<Authority["appendAttachmentBatch"]>>,
  { kind: "batch" }
>;

function batchRow(row: Batch["rows"][number]): AttachManyRow {
  const { task_id, from_version, current_version } = row;
  const fields = { task_id, from_version, current_version };
  if (row.kind === "attached" || row.kind === "unchanged")
    return { ...fields, outcome: row.kind, attached: row.attached };
  const rejected = { ...fields, outcome: "rejected", attached: 0 } as const;
  switch (row.kind) {
    case "malformed":
      return {
        ...rejected,
        error: {
          ...exitStatus(2),
          code: "invalid_args",
          message:
            "Invalid Attachment input. Check todo schema attach-many-input.",
        },
      };
    case "invalid_reference":
      return {
        ...rejected,
        error: {
          ...exitStatus(2),
          code: "invalid_args",
          message:
            "Invalid Attachment URI or file path. Check every Attachment and retry.",
          details: { current_version },
        },
      };
    case "conflict":
      return {
        ...rejected,
        error: {
          ...exitStatus(4),
          code: "occ_conflict",
          message: "Task changed. Read its current Version and retry.",
          details: { current_version },
        },
      };
    case "missing_task": {
      const { message, details } = missingTask(row.task_id, row.profile);
      return {
        ...rejected,
        error: {
          ...exitStatus(3),
          code: "not_found",
          message,
          details: { ...details, current_version },
        },
      };
    }
  }
}

export function attachmentBatchReport(batch: Batch): AttachManyReport {
  const { generated_at, dry_run, position } = batch;
  const items = batch.rows.map(batchRow);
  const totals = { attached: 0, unchanged: 0, rejected: 0 };
  for (const { outcome } of items) totals[outcome]++;
  return {
    ...(position ? { operation_position: position } : {}),
    generated_at,
    dry_run,
    items,
    totals,
  };
}
