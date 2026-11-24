import assert from "node:assert/strict";

// What a journey leaves in a build's Store, reduced to what both builds must agree on. A Task's version is
// `row_version` on candidate 15 and `version` on the rewrite (a documented, witnessed difference), every id,
// instant and actor is volatile, so only literals survive: titles, statuses, versions, occurrence dates and
// the kinds, versions and outcomes of the History steps that are about the Task itself.
type Obj = Readonly<Record<string, unknown>>;

export type TaskProjection = {
  readonly title: string;
  readonly status: string;
  readonly version: number;
  readonly occurrence: string | null;
  readonly rrule: string | null;
  // The titles of the Tasks this one depends on, sorted: only the Dependency journey reads them back (P1 8ee817a3).
  readonly depends_on?: readonly string[];
};
export type HistoryStep = string;

export function projectTask(
  task: Obj,
  versionKey: "row_version" | "version",
  rrule: string | null = null,
  dependsOn?: readonly string[],
): TaskProjection {
  const version = task[versionKey];
  assert.equal(typeof version, "number", `The Task has a ${versionKey}`);
  const occurrence = task.occurrence as Obj | null | undefined;
  return {
    title: String(task.title),
    status: String(task.status),
    version: version as number,
    occurrence: occurrence ? String(occurrence.date) : null,
    rrule,
    ...(dependsOn && { depends_on: [...dependsOn].sort() }),
  };
}

const subject = (entry: Obj): string | null => {
  const event = (entry.event ?? {}) as Obj;
  const task = (event.task ?? event.after ?? event.before) as Obj | undefined;
  return task && typeof task.id === "string"
    ? task.id
    : typeof event.task_id === "string"
      ? event.task_id
      : null;
};

// The committed steps that are about this Task, in order. History also files the events of other Tasks that
// name it (history-relevance.ts), which a projection leaves out.
export function ownSteps(history: readonly Obj[], task: string): HistoryStep[] {
  return history
    .filter((entry) => entry.outcome === "committed" && subject(entry) === task)
    .map((entry) => {
      const kind = String((entry.event as Obj).kind);
      return `${kind} ${entry.from_version ?? "none"}>${entry.to_version ?? "none"} committed`;
    });
}

export function rejectedSteps(
  history: readonly Obj[],
  task: string,
): HistoryStep[] {
  return history
    .filter((entry) => entry.outcome === "rejected" && subject(entry) === task)
    .map(
      (entry) =>
        `${String((entry.event as Obj).kind)} ${entry.from_version ?? "none"}>${entry.to_version ?? "none"} rejected`,
    );
}

export type ArmProjection = {
  readonly tasks: Readonly<Record<string, TaskProjection>>;
  readonly history: Readonly<Record<string, readonly HistoryStep[]>>;
};

// Differences between two arms' projections, keyed by the journey's own role names for its Tasks (never by id).
export function compareProjections(
  candidate: ArmProjection,
  rewrite: ArmProjection,
): string[] {
  const differences: string[] = [];
  for (const role of new Set([
    ...Object.keys(candidate.tasks),
    ...Object.keys(rewrite.tasks),
  ])) {
    const a = JSON.stringify(candidate.tasks[role] ?? null);
    const b = JSON.stringify(rewrite.tasks[role] ?? null);
    if (a !== b)
      differences.push(`task ${role}: candidate ${a} against rewrite ${b}`);
  }
  for (const role of new Set([
    ...Object.keys(candidate.history),
    ...Object.keys(rewrite.history),
  ])) {
    const a = JSON.stringify(candidate.history[role] ?? null);
    const b = JSON.stringify(rewrite.history[role] ?? null);
    if (a !== b)
      differences.push(`history ${role}: candidate ${a} against rewrite ${b}`);
  }
  return differences;
}
