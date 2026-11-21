import { Schema } from "effect";
import type { TaskId } from "../../entities/ids.ts";
import type { Project } from "../../entities/project.ts";
import type { Tag } from "../../entities/tag.ts";
import type { Task } from "../../entities/task.ts";
import { CalendarDate, type TaskTime } from "../../entities/time.ts";
import { dependencyState } from "../../graph/queries.ts";
import type { TaskGraph } from "../../graph/task-graph.ts";
import { tagKey } from "../../task-input/tag-name.ts";
import { compareTaskDay, taskDay } from "../../time/task-day.ts";
import {
  type FilterComparison,
  type FilterDay,
  type FilterNumber,
  type TaskFilter,
  type TaskPredicate,
  weekdays,
} from "./ast.ts";

/** Facts from one authorized Read cut, before narrowing to a view. */
export type TaskFilterRead = {
  readonly graph: TaskGraph;
  readonly projects: readonly Project[];
  readonly tags: readonly Tag[];
};

export type TaskFilterClock = { readonly day: CalendarDate };

type TaskFilterInput = {
  readonly read: TaskFilterRead;
  readonly clock: TaskFilterClock;
  readonly filter?: TaskFilter;
  readonly orderedTaskIds: readonly TaskId[];
};

type Matches = (task: Task) => boolean;
const isCalendarDate = Schema.is(CalendarDate);

function offsets(
  day: Exclude<FilterDay, { kind: "missing" | "date" }>,
  utc: Date,
): number {
  switch (day.kind) {
    case "today":
      return 0;
    case "tomorrow":
      return 1;
    case "weekday":
      return (weekdays.indexOf(day.weekday) - utc.getUTCDay() + 7) % 7;
  }
}

function dateMatcher(
  day: FilterDay,
  clock: TaskFilterClock,
): (time: TaskTime | null) => boolean {
  if (day.kind === "missing") return (time) => time === null;
  if (day.kind === "date")
    return (time) => compareTaskDay(taskDay(time), day.day) === 0;
  const utc = new Date(clock.day);
  const offset = offsets(day, utc);
  if (offset === 0)
    return (time) => compareTaskDay(taskDay(time), clock.day) === 0;
  utc.setUTCDate(utc.getUTCDate() + offset);
  // A relative day outside the wire calendar has no concrete date to match.
  const [target] = utc.toISOString().split("T");
  if (!isCalendarDate(target)) return () => false;
  return (time) => compareTaskDay(taskDay(time), target) === 0;
}

function compare<T extends number | bigint>(
  actual: T,
  operator: FilterComparison,
  bound: T,
): boolean {
  switch (operator) {
    case "<":
      return actual < bound;
    case "<=":
      return actual <= bound;
    case ">":
      return actual > bound;
    case ">=":
      return actual >= bound;
  }
}

function numberMatcher<
  Actual extends number | bigint,
  Value extends number | string,
>(
  rule: FilterNumber<Value>,
  equal: (actual: number, value: Value) => boolean,
  order: (actual: number) => Actual,
  bound: (value: Value) => Actual,
): (actual: number | null) => boolean {
  switch (rule.kind) {
    case "missing":
      return (actual) => actual === null;
    case "equal":
      return (actual) => actual !== null && equal(actual, rule.value);
    case "comparison": {
      const limit = bound(rule.value);
      return (actual) =>
        actual !== null && compare(order(actual), rule.operator, limit);
    }
  }
}

function predicateMatcher(
  predicate: TaskPredicate,
  read: TaskFilterRead,
  clock: TaskFilterClock,
): Matches {
  const { graph, projects, tags } = read;
  const { profile_id } = graph;
  switch (predicate.kind) {
    case "ProjectName": {
      const ids = new Set(
        projects
          .filter(
            (project) =>
              project.profile_id === profile_id &&
              project.name === predicate.name,
          )
          .map((project) => project.id),
      );
      return (task) => task.project_id !== null && ids.has(task.project_id);
    }
    case "ProjectId": {
      const known = projects.some(
        (project) =>
          project.profile_id === profile_id && project.id === predicate.id,
      );
      return (task) => known && task.project_id === predicate.id;
    }
    case "TagName": {
      const key = tagKey(predicate.name);
      const ids = new Set(
        tags
          .filter(
            (tag) => tag.profile_id === profile_id && tagKey(tag.name) === key,
          )
          .map((tag) => tag.id),
      );
      return (task) => task.tags.some((id) => ids.has(id));
    }
    case "TagId": {
      const known = tags.some(
        (tag) => tag.profile_id === profile_id && tag.id === predicate.id,
      );
      return (task) => known && task.tags.includes(predicate.id);
    }
    case "Status":
      return predicate.status === "closed"
        ? (task) => task.status === "done" || task.status === "cancelled"
        : (task) => task.status === predicate.status;
    case "Priority":
      return (task) => task.priority === predicate.priority;
    case "Ready":
      return (task) => dependencyState(graph, task.id).ready;
    case "Blocked":
      return (task) => dependencyState(graph, task.id).blocked;
    case "Due": {
      const matches = dateMatcher(predicate.day, clock);
      return (task) => matches(task.due_at);
    }
    case "Scheduled": {
      const matches = dateMatcher(predicate.day, clock);
      return (task) => matches(task.scheduled_at);
    }
    case "Energy": {
      const matches = numberMatcher(
        predicate.number,
        (a, b) => a === b,
        Number,
        Number,
      );
      return (task) => matches(task.energy);
    }
    case "Estimate": {
      const matches = numberMatcher(
        predicate.number,
        (a, b) => String(a) === b,
        BigInt,
        BigInt,
      );
      return (task) => matches(task.estimate_min);
    }
    case "Attachment": {
      const substring = predicate.substring.trim().toLowerCase();
      if (!substring) return () => true;
      return (task) =>
        (task.attachments ?? []).some((attachment) =>
          [
            attachment.label,
            attachment.name,
            attachment.kind === "link" ? attachment.url : attachment.path,
          ].some((value) => value?.toLowerCase().includes(substring)),
        );
    }
    case "IdPrefix": {
      const prefix = predicate.prefix.toLowerCase();
      return (task) => task.id.toLowerCase().startsWith(prefix);
    }
  }
}

/** Narrow an ordered set of candidates before search, using facts from one authorized Read cut. */
export function filterTaskCandidates({
  read,
  clock,
  filter,
  orderedTaskIds,
}: TaskFilterInput): readonly Task[] {
  const matches =
    filter?.predicates.map((predicate) =>
      predicateMatcher(predicate, read, clock),
    ) ?? [];
  const tasks: Task[] = [];
  for (const id of orderedTaskIds) {
    const task = read.graph.task(id);
    if (task && matches.every((match) => match(task))) tasks.push(task);
  }
  return tasks;
}

export type ListViewFilter = {
  readonly today?: boolean;
  readonly overdue?: boolean;
  readonly inbox?: boolean;
};

/** Run the flat List view flags after text and its meter. Keep the search rows intact. */
export function filterListView<
  Row extends Pick<Task, "status" | "due_at" | "scheduled_at">,
>(
  rows: readonly Row[],
  view: ListViewFilter,
  clock: TaskFilterClock,
): readonly Row[] {
  if (!view.today && !view.overdue && !view.inbox) return rows;
  return rows.filter((task) => {
    const due =
      view.today || view.overdue
        ? compareTaskDay(taskDay(task.due_at), clock.day)
        : null;
    return (
      (!view.today ||
        due === 0 ||
        compareTaskDay(taskDay(task.scheduled_at), clock.day) === 0) &&
      (!view.overdue || (task.status === "open" && due === -1)) &&
      (!view.inbox ||
        (task.status === "open" &&
          task.due_at === null &&
          task.scheduled_at === null))
    );
  });
}

export type CatalogFilterGroup<Name extends string = string> = {
  readonly name: Name;
  readonly task_ids: readonly TaskId[];
};

/** Intersect the existing Catalog groups with matching ids, retaining order and empty groups. */
export function filterCatalogGroups<Name extends string>(
  groups: readonly CatalogFilterGroup<Name>[],
  matchingIds: ReadonlySet<TaskId>,
): readonly CatalogFilterGroup<Name>[] {
  return groups.map(({ name, task_ids }) => ({
    name,
    task_ids: task_ids.filter((id) => matchingIds.has(id)),
  }));
}

/** Catalog starts with MP-4 view groups at the same cut and day, before text and its meter. */
export function filterCatalogCandidates<Name extends string>({
  groups,
  orderedTaskIds,
  ...input
}: TaskFilterInput & {
  readonly groups: readonly CatalogFilterGroup<Name>[];
}): {
  readonly candidates: readonly Task[];
  readonly groups: readonly CatalogFilterGroup<Name>[];
} {
  const members = new Set(groups.flatMap(({ task_ids }) => task_ids));
  const candidates = filterTaskCandidates({
    ...input,
    orderedTaskIds: orderedTaskIds.filter((id) => members.has(id)),
  });
  return {
    candidates,
    groups: filterCatalogGroups(
      groups,
      new Set(candidates.map(({ id }) => id)),
    ),
  };
}
