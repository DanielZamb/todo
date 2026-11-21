import type { ProfileCatalog, ViewClock } from "@todo/contract";
import type { Project, Tag, Task, TaskId } from "@todo/domain";
import { compareNames } from "./catalog-order.ts";
import { planningMembership } from "./planning.ts";

type CatalogFacts = {
  readonly profile: ProfileCatalog["profile"];
  readonly projects: readonly Project[];
  readonly tags: readonly Tag[];
  readonly tasks: readonly Task[];
  readonly day: ViewClock["day"];
};

function group<const Name extends string>(name: Name) {
  const task_ids: TaskId[] = [];
  return { name, task_ids };
}

export function deriveCatalog({
  profile,
  projects,
  tags,
  tasks,
  day,
}: CatalogFacts): Omit<ProfileCatalog, "dependency_order" | "lightest_first"> {
  const scopedProjects = projects.filter(
    (row) => row.profile_id === profile.id,
  );
  const scopedTags = tags.filter((row) => row.profile_id === profile.id);
  const projectCounts = new Map(scopedProjects.map(({ id }) => [id, 0]));
  const tagCounts = new Map(scopedTags.map(({ id }) => [id, 0]));

  const priority = {
    P1: group("P1"),
    P2: group("P2"),
    P3: group("P3"),
    P4: group("P4"),
  };
  const today = {
    Overdue: group("Overdue"),
    "Due today": group("Due today"),
    "Scheduled today": group("Scheduled today"),
  };
  const scheduled = group("Scheduled");
  const inbox = group("Inbox");
  let openCount = 0;
  for (const task of tasks) {
    const membership = planningMembership(task, day);
    if (task.project_id !== null) {
      const count = projectCounts.get(task.project_id);
      if (count === undefined) throw new RangeError("Inconsistent Profile cut");
      if (membership) projectCounts.set(task.project_id, count + 1);
    }
    for (const tag of new Set(task.tags)) {
      const count = tagCounts.get(tag);
      if (count === undefined) throw new RangeError("Inconsistent Profile cut");
      if (membership) tagCounts.set(tag, count + 1);
    }

    priority[task.priority].task_ids.push(task.id);
    if (!membership) continue;
    openCount++;
    if (membership.today) today[membership.today].task_ids.push(task.id);
    if (membership.scheduled) scheduled.task_ids.push(task.id);
    if (membership.inbox) inbox.task_ids.push(task.id);
  }

  return {
    profile,
    projects: scopedProjects.sort(compareNames).map((project) => ({
      ...project,
      open_task_count: projectCounts.get(project.id) ?? 0,
    })),
    tags: scopedTags.sort(compareNames).map((tag) => ({
      ...tag,
      open_task_count: tagCounts.get(tag.id) ?? 0,
    })),
    counts: {
      all: openCount,
      today:
        today.Overdue.task_ids.length +
        today["Due today"].task_ids.length +
        today["Scheduled today"].task_ids.length,
      overdue: today.Overdue.task_ids.length,
      scheduled: scheduled.task_ids.length,
      inbox: inbox.task_ids.length,
    },
    views: {
      all: [priority.P1, priority.P2, priority.P3, priority.P4],
      today: [today.Overdue, today["Due today"], today["Scheduled today"]],
      overdue: [today.Overdue],
      scheduled: [scheduled],
      inbox: [inbox],
    },
  };
}
