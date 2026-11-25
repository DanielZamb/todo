import { isRecord, type SseFrameObservation } from "./m71-offer8-model.ts";

function hasValidVersionSnapshot(
  node: unknown,
  pathLabel: string,
  failures: string[],
  expectedRowVersion?: number,
): boolean {
  if (!isRecord(node)) {
    failures.push(`${pathLabel}: expected snapshot object`);
    return false;
  }
  if (node.entity_version !== 1) {
    failures.push(
      `${pathLabel}: expected entity_version === 1, got ${String(node.entity_version)}`,
    );
    return false;
  }
  if (
    typeof node.row_version !== "number" ||
    !Number.isInteger(node.row_version) ||
    node.row_version < 1
  ) {
    failures.push(
      `${pathLabel}: expected positive integer row_version, got ${String(node.row_version)}`,
    );
    return false;
  }
  if (
    expectedRowVersion !== undefined &&
    node.row_version !== expectedRowVersion
  ) {
    failures.push(
      `${pathLabel}: expected row_version === ${expectedRowVersion}, got ${node.row_version}`,
    );
    return false;
  }
  return true;
}

export interface HistoryVersionVerification {
  readonly ok: boolean;
  readonly pathsVerified: readonly string[];
  readonly failures: readonly string[];
}

export function verifyHistoryEventVersions(
  entries: readonly unknown[],
): HistoryVersionVerification {
  const verified = new Set<string>();
  const failures: string[] = [];

  const checkSnapshot = (node: unknown, pathLabel: string, key: string) => {
    if (hasValidVersionSnapshot(node, pathLabel, failures)) {
      verified.add(key);
    }
  };

  const checkPairs = (
    items: unknown,
    entryIdx: number,
    listPath: string,
    keyPrefix: string,
  ) => {
    if (!Array.isArray(items)) return;
    items.forEach((pair, idx) => {
      if (!isRecord(pair)) return;
      if ("before" in pair && pair.before !== null) {
        checkSnapshot(
          pair.before,
          `entries[${entryIdx}].${listPath}[${idx}].before`,
          `${keyPrefix}.before`,
        );
      }
      if ("after" in pair && pair.after !== null) {
        checkSnapshot(
          pair.after,
          `entries[${entryIdx}].${listPath}[${idx}].after`,
          `${keyPrefix}.after`,
        );
      }
    });
  };

  entries.forEach((entry, entryIdx) => {
    if (!isRecord(entry) || !isRecord(entry.event)) return;
    const ev = entry.event;

    for (const key of ["task", "before", "after"] as const) {
      if (key in ev && ev[key] !== null) {
        checkSnapshot(
          ev[key],
          `entries[${entryIdx}].event.${key}`,
          `event.${key}`,
        );
      }
    }
    if (Array.isArray(ev.next_occurrences)) {
      ev.next_occurrences.forEach((occ, idx) => {
        checkSnapshot(
          occ,
          `entries[${entryIdx}].event.next_occurrences[${idx}]`,
          "event.next_occurrences.item",
        );
      });
    }
    checkPairs(ev.tasks, entryIdx, "event.tasks", "event.tasks.item");
    if (isRecord(ev.replay)) {
      checkPairs(
        ev.replay.tasks,
        entryIdx,
        "event.replay.tasks",
        "event.replay.tasks.item",
      );
    }
    if (
      isRecord(ev.details) &&
      isRecord(ev.details.witness) &&
      isRecord(ev.details.witness.details)
    ) {
      const wd = ev.details.witness.details;
      if (Array.isArray(wd.blockers)) {
        wd.blockers.forEach((b, idx) => {
          checkSnapshot(
            b,
            `entries[${entryIdx}].event.details.witness.details.blockers[${idx}]`,
            "event.details.witness.details.blockers.item",
          );
        });
      }
      if (Array.isArray(wd.done_dependents)) {
        wd.done_dependents.forEach((d, idx) => {
          checkSnapshot(
            d,
            `entries[${entryIdx}].event.details.witness.details.done_dependents[${idx}]`,
            "event.details.witness.details.done_dependents.item",
          );
        });
      }
    }
  });

  return {
    ok: failures.length === 0,
    pathsVerified: [...verified].sort(),
    failures,
  };
}

export function verifySseRawTaskVersions(
  frames: readonly SseFrameObservation[],
  targetTaskId: string,
): { readonly ok: boolean; readonly failures: readonly string[] } {
  const failures: string[] = [];
  let sawCreate = false;
  const editAfterVersions: number[] = [];

  for (const frame of frames) {
    if (frame.event !== "operation" || !isRecord(frame.data)) continue;
    const ev = frame.data.event;
    if (!isRecord(ev)) continue;

    if (
      ev.kind === "TaskCreated" &&
      isRecord(ev.task) &&
      ev.task.id === targetTaskId
    ) {
      if (
        hasValidVersionSnapshot(ev.task, "sse.TaskCreated.task", failures, 1)
      ) {
        sawCreate = true;
      }
    }
    if (
      ev.kind === "TaskEdited" &&
      isRecord(ev.before) &&
      isRecord(ev.after) &&
      (ev.task_id === targetTaskId || ev.before.id === targetTaskId)
    ) {
      const idx = editAfterVersions.length;
      const beforeVer = idx < 2 ? idx + 1 : undefined;
      const afterVer = idx < 2 ? idx + 2 : undefined;
      const beforeOk = hasValidVersionSnapshot(
        ev.before,
        `sse.TaskEdited[${idx}].before`,
        failures,
        beforeVer,
      );
      const afterOk = hasValidVersionSnapshot(
        ev.after,
        `sse.TaskEdited[${idx}].after`,
        failures,
        afterVer,
      );
      if (
        beforeOk &&
        afterOk &&
        typeof ev.before.row_version === "number" &&
        typeof ev.after.row_version === "number"
      ) {
        if (ev.after.row_version !== ev.before.row_version + 1) {
          failures.push(
            `sse.TaskEdited[${idx}]: expected sequential version increment`,
          );
        }
        editAfterVersions.push(ev.after.row_version);
      }
    }
  }

  if (!sawCreate) failures.push(`Missing SSE TaskCreated for ${targetTaskId}`);
  if (editAfterVersions.length < 2) {
    failures.push(
      `Expected at least 2 SSE TaskEdited frames for ${targetTaskId}, saw ${editAfterVersions.length}`,
    );
  }

  return { ok: failures.length === 0, failures };
}
