import { DependencyEdge, Project, Recurrence, Tag, Task } from "@todo/domain";
import type { OpLogEntry } from "@todo/domain/history";
import { Schema } from "effect";
import type { ProfileFacts } from "../projection/derive.ts";

const sameTask = Schema.toEquivalence(Task);
const sameRule = Schema.toEquivalence(Recurrence);
const sameDependencies = Schema.toEquivalence(Schema.Array(DependencyEdge));
const sameProjects = Schema.toEquivalence(Schema.Array(Project));
const sameTags = Schema.toEquivalence(Schema.Array(Tag));

export function ruleEditTasks(
  entry: OpLogEntry,
  prior: ProfileFacts,
  next: ProfileFacts,
): { readonly before: Task; readonly after: Task } | undefined {
  if (entry.outcome !== "committed" || entry.event.kind !== "TaskEdited")
    return;
  const {
    series_before,
    series_after,
    after: { id },
  } = entry.event;
  if (
    series_before?.deleted_at !== null ||
    series_after?.deleted_at !== null ||
    series_before.id !== series_after.id
  )
    return;
  const ruleBefore = prior.series.find(({ id }) => id === series_before.id);
  const ruleAfter = next.series.find(({ id }) => id === series_after.id);
  if (
    !ruleBefore ||
    !ruleAfter ||
    sameRule(ruleBefore.recurrence, ruleAfter.recurrence)
  )
    return;

  // A TaskEdited replaces one Task. Compare its actual facts, since even a
  // recurrence edit can also change scheduling, text, Project or Tags.
  const before = prior.tasks.find((task) => task.id === id);
  const after = next.tasks.find((task) => task.id === id);
  if (
    before?.deleted_at !== null ||
    after?.deleted_at !== null ||
    !sameTask(
      { ...before, version: after.version, updated_at: after.updated_at },
      after,
    ) ||
    prior.profile !== next.profile ||
    !sameDependencies(prior.dependencies, next.dependencies) ||
    !sameProjects(prior.projects, next.projects) ||
    !sameTags(prior.tags, next.tags)
  )
    return;
  return { before, after };
}
