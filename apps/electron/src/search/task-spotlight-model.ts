import type { ProfileSnapshot } from "@todo/client-core";
import { isClosed } from "../tasks/list-signals.ts";
import type { CatalogSearchResult } from "./use-search-results.ts";

export type SpotlightReason = "due" | "energy" | "unblocks";
export type SpotlightTask = CatalogSearchResult["tasks"][number];

export type SpotlightItem = {
  readonly reason: SpotlightReason;
  readonly task: SpotlightTask;
  readonly daysUntilDue: number | null;
  readonly energy: number;
  readonly unblocks: number;
  readonly project: string | undefined;
  readonly fact: string;
};

const dayMs = 86_400_000;

export function spotlightDueLabel(days: number | null): string {
  if (days === null) return "";
  if (days < -1) return `Overdue ${-days} days`;
  if (days === -1) return "Overdue since yesterday";
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due in ${days} days`;
}

function dayInZone(isoInstant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(isoInstant));
}

function daysUntilTaskDue(
  task: SpotlightTask,
  clock: ProfileSnapshot["view_clock"],
): number | null {
  if (!task.due_at || isClosed(task)) return null;
  const todayMs = Date.parse(`${clock.day}T00:00:00Z`);
  if (task.due_at.kind === "date") {
    return Math.round(
      (Date.parse(`${task.due_at.date}T00:00:00Z`) - todayMs) / dayMs,
    );
  }
  const nowMs = Date.parse(clock.now);
  const dueMs = Date.parse(task.due_at.utc);
  if (dueMs < nowMs) {
    return Math.min(-1, Math.floor((dueMs - nowMs) / dayMs));
  }
  const zone = task.due_at.time_zone || clock.time_zone;
  const dueDay = dayInZone(task.due_at.utc, zone);
  return Math.round((Date.parse(`${dueDay}T00:00:00Z`) - todayMs) / dayMs);
}

/** Picks up to 3 distinct open Tasks over current search results (presentation only, ADR-0014 compliant). */
export function computeTaskSpotlight(
  tasks: CatalogSearchResult["tasks"],
  snapshot: ProfileSnapshot,
): readonly SpotlightItem[] {
  if (tasks.length === 0) return [];
  const projects = new Map(
    snapshot.catalog.projects.map(({ id, name }) => [id, name]),
  );
  const dependents = new Map<string, number>();
  for (const { blocker_id, dependent_id } of snapshot.dependencies.values()) {
    const dependent = snapshot.tasks.get(dependent_id);
    if (dependent && !isClosed(dependent)) {
      dependents.set(blocker_id, (dependents.get(blocker_id) ?? 0) + 1);
    }
  }

  const candidates = tasks
    .filter((task) => !isClosed(task))
    .map((task) => ({
      task,
      daysUntilDue: daysUntilTaskDue(task, snapshot.view_clock),
      energy: task.energy ?? 0,
      unblocks: dependents.get(task.id) ?? 0,
      project:
        task.project_id === null ? undefined : projects.get(task.project_id),
    }));

  const taken = new Set<string>();
  const pick = (
    reason: SpotlightReason,
    eligible: (row: (typeof candidates)[number]) => boolean,
    score: (row: (typeof candidates)[number]) => number,
    fact: (row: (typeof candidates)[number]) => string,
  ): SpotlightItem[] => {
    const best = candidates
      .filter((row) => !taken.has(row.task.id) && eligible(row))
      .sort((left, right) => score(left) - score(right))[0];
    if (!best) return [];
    taken.add(best.task.id);
    return [{ reason, ...best, fact: fact(best) }];
  };

  return [
    ...pick(
      "due",
      (row) => row.daysUntilDue !== null,
      (row) => row.daysUntilDue ?? 0,
      (row) => spotlightDueLabel(row.daysUntilDue),
    ),
    ...pick(
      "energy",
      (row) => row.energy > 0,
      (row) => -row.energy,
      (row) => `Energy ${row.energy} of 5`,
    ),
    ...pick(
      "unblocks",
      (row) => row.unblocks > 0,
      (row) => -row.unblocks,
      (row) =>
        row.unblocks === 1
          ? "Unblocks 1 task"
          : `Unblocks ${row.unblocks} tasks`,
    ),
  ];
}
