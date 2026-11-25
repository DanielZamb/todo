import type { ProfileSnapshot } from "@todo/client-core";
import type { ProfileDirectoryEntry } from "../session/session-profiles.ts";
import type { Task } from "../tasks/commands.ts";

export interface DirectoryProjectRef {
  readonly id: string;
  readonly name: string;
}

export interface TaskLoadItem {
  readonly id: string;
  readonly project_id: string | null;
  readonly project: string | null;
  readonly status: string;
  readonly priority: Task["priority"] | null;
  readonly energy: number | null;
  readonly due: Task["due_at"] | string | null;
  readonly depends_on_count: number;
  readonly is_blocked: boolean;
}

export interface PriorityMix {
  readonly p1: number;
  readonly p2: number;
  readonly p3: number;
  readonly p4: number;
}

export interface ProjectLoad {
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  readonly isNoProject: boolean;
  readonly open: number;
  readonly energy: number;
  readonly weighted: number;
  readonly unweighted: number;
  readonly perTaskEnergy: number;
  readonly priorities: PriorityMix;
  readonly links: number;
  readonly blocked: number;
  readonly overdue: number;
}

export interface ProfileLoad {
  readonly id: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly loadState: "loaded" | "fallback";
  readonly fallbackMessage?: string | undefined;
  readonly summary: {
    readonly open: number;
    readonly energy: number;
    readonly weighted: number;
    readonly unweighted: number;
    readonly perTaskEnergy: number;
    readonly priorities: PriorityMix;
    readonly links: number;
    readonly blocked: number;
    readonly overdue: number;
  };
  readonly projects: readonly ProjectLoad[];
  readonly fallbackProjects: readonly DirectoryProjectRef[];
}

export interface ProfileCallout {
  readonly id:
    | "most-energy"
    | "most-open"
    | "most-p1"
    | "most-blocked"
    | "most-overdue";
  readonly label: string;
  readonly value: string;
  readonly detail: string;
  readonly tone?: "important" | "danger" | undefined;
}

export interface LoadScaleMax {
  readonly open: number;
  readonly energy: number;
  readonly perTaskEnergy: number;
  readonly links: number;
  readonly p1: number;
}

function isClosedStatus(status: string): boolean {
  return status === "done" || status === "cancelled";
}

function dueDayString(due: Task["due_at"] | string | null | undefined): string {
  if (!due) return "";
  if (typeof due === "string") return due.slice(0, 10);
  if (due.kind === "date") return due.date;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: due.time_zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(due.utc));
}

export function hasOverdueDue(
  due: Task["due_at"] | string | null | undefined,
  todayDay: string,
): boolean {
  if (!due) return false;
  const day = dueDayString(due);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  return day < todayDay;
}

export function snapshotToTaskLoads(
  snapshot: ProfileSnapshot,
): readonly TaskLoadItem[] {
  const projectNames = new Map(
    snapshot.catalog.projects.map((project) => [project.id, project.name]),
  );
  const dependencyCounts = new Map<string, number>();
  const openBlockerCounts = new Map<string, number>();

  for (const edge of snapshot.dependencies.values()) {
    dependencyCounts.set(
      edge.dependent_id,
      (dependencyCounts.get(edge.dependent_id) ?? 0) + 1,
    );
    const blocker = snapshot.tasks.get(edge.blocker_id);
    if (blocker && !isClosedStatus(blocker.status)) {
      openBlockerCounts.set(
        edge.dependent_id,
        (openBlockerCounts.get(edge.dependent_id) ?? 0) + 1,
      );
    }
  }

  return [...snapshot.tasks.values()].map((task) => {
    const graphRow = snapshot.graph.get(task.id);
    const isBlocked =
      !isClosedStatus(task.status) &&
      (graphRow?.blocked ?? (openBlockerCounts.get(task.id) ?? 0) > 0);
    return {
      id: task.id,
      project_id: task.project_id,
      project:
        task.project_id === null
          ? null
          : (projectNames.get(task.project_id) ?? task.project_id),
      status: task.status,
      priority: task.priority,
      energy: task.energy,
      due: task.due_at,
      depends_on_count: dependencyCounts.get(task.id) ?? 0,
      is_blocked: isBlocked,
    };
  });
}

type BucketAccumulator = {
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  readonly isNoProject: boolean;
  open: number;
  energy: number;
  weighted: number;
  unweighted: number;
  p1: number;
  p2: number;
  p3: number;
  p4: number;
  links: number;
  blocked: number;
  overdue: number;
};

function makeBucket(
  key: string,
  id: string | null,
  name: string,
  isNoProject: boolean,
): BucketAccumulator {
  return {
    key,
    id,
    name,
    isNoProject,
    open: 0,
    energy: 0,
    weighted: 0,
    unweighted: 0,
    p1: 0,
    p2: 0,
    p3: 0,
    p4: 0,
    links: 0,
    blocked: 0,
    overdue: 0,
  };
}

function finalizeBucket(bucket: BucketAccumulator): ProjectLoad {
  return {
    key: bucket.key,
    id: bucket.id,
    name: bucket.name,
    isNoProject: bucket.isNoProject,
    open: bucket.open,
    energy: bucket.energy,
    weighted: bucket.weighted,
    unweighted: bucket.unweighted,
    perTaskEnergy: bucket.weighted > 0 ? bucket.energy / bucket.weighted : 0,
    priorities: {
      p1: bucket.p1,
      p2: bucket.p2,
      p3: bucket.p3,
      p4: bucket.p4,
    },
    links: bucket.links,
    blocked: bucket.blocked,
    overdue: bucket.overdue,
  };
}

function accumulateTask(
  bucket: BucketAccumulator,
  task: TaskLoadItem,
  todayDay: string,
) {
  bucket.open += 1;
  if (typeof task.energy === "number" && Number.isFinite(task.energy)) {
    bucket.energy += task.energy;
    bucket.weighted += 1;
  } else {
    bucket.unweighted += 1;
  }
  if (task.priority === "P1") bucket.p1 += 1;
  else if (task.priority === "P2") bucket.p2 += 1;
  else if (task.priority === "P3") bucket.p3 += 1;
  else if (task.priority === "P4") bucket.p4 += 1;
  bucket.links += task.depends_on_count;
  if (task.is_blocked) bucket.blocked += 1;
  if (hasOverdueDue(task.due, todayDay)) bucket.overdue += 1;
}

export function projectLoads(
  tasks: readonly TaskLoadItem[],
  directoryProjects: readonly DirectoryProjectRef[],
  todayDay: string,
): readonly ProjectLoad[] {
  const byProjectId = new Map<string, BucketAccumulator>();
  for (const project of directoryProjects) {
    byProjectId.set(
      project.id,
      makeBucket(`id:${project.id}`, project.id, project.name, false),
    );
  }
  const byNameFallback = new Map<string, BucketAccumulator>();
  let noProjectBucket: BucketAccumulator | undefined;

  for (const task of tasks) {
    if (isClosedStatus(task.status)) continue;
    let bucket: BucketAccumulator | undefined;
    if (task.project_id !== null) {
      bucket = byProjectId.get(task.project_id);
      if (!bucket) {
        const label = task.project ?? task.project_id;
        bucket = makeBucket(
          `id:${task.project_id}`,
          task.project_id,
          label,
          false,
        );
        byProjectId.set(task.project_id, bucket);
      }
    } else if (task.project) {
      const normalized = task.project.trim();
      bucket =
        [...byProjectId.values()].find(
          (entry) => entry.name.toLowerCase() === normalized.toLowerCase(),
        ) ?? byNameFallback.get(normalized.toLowerCase());
      if (!bucket) {
        bucket = makeBucket(`name:${normalized}`, null, normalized, false);
        byNameFallback.set(normalized.toLowerCase(), bucket);
      }
    } else {
      noProjectBucket ??= makeBucket("no-project", null, "No Project", true);
      bucket = noProjectBucket;
    }
    accumulateTask(bucket, task, todayDay);
  }

  const allBuckets: ProjectLoad[] = [
    ...[...byProjectId.values()].map(finalizeBucket),
    ...[...byNameFallback.values()].map(finalizeBucket),
    ...(noProjectBucket ? [finalizeBucket(noProjectBucket)] : []),
  ];

  return allBuckets.toSorted((left, right) => {
    if (left.isNoProject !== right.isNoProject) {
      return left.isNoProject ? 1 : -1;
    }
    if (right.energy !== left.energy) return right.energy - left.energy;
    if (right.open !== left.open) return right.open - left.open;
    return left.name.localeCompare(right.name);
  });
}

export function buildProfileLoad({
  id,
  name,
  isActive,
  tasks,
  projects,
  todayDay,
}: {
  readonly id: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly tasks: readonly TaskLoadItem[];
  readonly projects: readonly DirectoryProjectRef[];
  readonly todayDay: string;
}): ProfileLoad {
  const total = makeBucket(`profile:${id}`, id, name, false);
  for (const task of tasks) {
    if (isClosedStatus(task.status)) continue;
    accumulateTask(total, task, todayDay);
  }
  const finalized = finalizeBucket(total);
  return {
    id,
    name,
    isActive,
    loadState: "loaded",
    summary: {
      open: finalized.open,
      energy: finalized.energy,
      weighted: finalized.weighted,
      unweighted: finalized.unweighted,
      perTaskEnergy: finalized.perTaskEnergy,
      priorities: finalized.priorities,
      links: finalized.links,
      blocked: finalized.blocked,
      overdue: finalized.overdue,
    },
    projects: projectLoads(tasks, projects, todayDay),
    fallbackProjects: projects,
  };
}

export function buildFallbackProfileLoad({
  entry,
  isActive,
  message,
}: {
  readonly entry: Pick<
    ProfileDirectoryEntry,
    "id" | "name" | "projects" | "open_task_count"
  >;
  readonly isActive: boolean;
  readonly message: string;
}): ProfileLoad {
  const fallbackProjects = entry.projects ?? [];
  return {
    id: entry.id,
    name: entry.name,
    isActive,
    loadState: "fallback",
    fallbackMessage: message,
    summary: {
      open: entry.open_task_count,
      energy: 0,
      weighted: 0,
      unweighted: 0,
      perTaskEnergy: 0,
      priorities: { p1: 0, p2: 0, p3: 0, p4: 0 },
      links: 0,
      blocked: 0,
      overdue: 0,
    },
    projects: [],
    fallbackProjects,
  };
}

export function profileCallouts(
  profiles: readonly ProfileLoad[],
): readonly ProfileCallout[] {
  const loaded = profiles.filter((profile) => profile.loadState === "loaded");
  if (loaded.length === 0) return [];

  const leader = (read: (profile: ProfileLoad) => number) =>
    loaded.reduce((best, current) =>
      read(current) > read(best) ? current : best,
    );

  const topEnergy = leader((p) => p.summary.energy);
  const topOpen = leader((p) => p.summary.open);
  const topP1 = leader((p) => p.summary.priorities.p1);
  const topBlocked = leader((p) => p.summary.blocked);
  const topOverdue = leader((p) => p.summary.overdue);

  return [
    {
      id: "most-energy",
      label: "Most energy",
      value: `${topEnergy.summary.energy}`,
      detail: topEnergy.summary.energy > 0 ? topEnergy.name : "None rated",
    },
    {
      id: "most-open",
      label: "Most open",
      value: `${topOpen.summary.open}`,
      detail: topOpen.summary.open > 0 ? topOpen.name : "None open",
    },
    {
      id: "most-p1",
      label: "Most P1",
      value: `${topP1.summary.priorities.p1}`,
      detail: topP1.summary.priorities.p1 > 0 ? topP1.name : "No P1 tasks",
    },
    {
      id: "most-blocked",
      label: "Most blocked",
      value: `${topBlocked.summary.blocked}`,
      detail: topBlocked.summary.blocked > 0 ? topBlocked.name : "None blocked",
    },
    {
      id: "most-overdue",
      label: "Most overdue",
      value: `${topOverdue.summary.overdue}`,
      detail: topOverdue.summary.overdue > 0 ? topOverdue.name : "None overdue",
      tone: "important",
    },
  ];
}

export function computeLoadScale(
  profiles: readonly ProfileLoad[],
): LoadScaleMax {
  let open = 0;
  let energy = 0;
  let perTaskEnergy = 0;
  let links = 0;
  let p1 = 0;

  for (const profile of profiles) {
    open = Math.max(open, profile.summary.open);
    energy = Math.max(energy, profile.summary.energy);
    perTaskEnergy = Math.max(perTaskEnergy, profile.summary.perTaskEnergy);
    links = Math.max(links, profile.summary.links);
    p1 = Math.max(p1, profile.summary.priorities.p1);
  }

  return {
    open: Math.max(1, open),
    energy: Math.max(1, energy),
    perTaskEnergy: Math.max(1, perTaskEnergy),
    links: Math.max(1, links),
    p1: Math.max(1, p1),
  };
}

export function formatPerTaskEnergy(value: number): string {
  return Number.isInteger(value) ? `${value}` : value.toFixed(1);
}
