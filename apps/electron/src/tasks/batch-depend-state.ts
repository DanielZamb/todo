import type { ProfileSnapshot } from "@todo/client-core";
import type { BatchEdgeReport, BatchEdgeRequest } from "@todo/contract";
import type { Task } from "./commands.ts";
import {
  type FailureRole,
  failureRole,
  refusalView,
  type Witness,
  warningView,
} from "./dependency-presentation.ts";

export type BatchEdgeAction = "depend" | "undepend";

export type BatchEdgeDraftItem = {
  readonly id: number;
  readonly action: BatchEdgeAction;
  readonly dependentId: Task["id"];
  readonly blockerId: Task["id"];
};

export type BatchDependDrawn = {
  readonly through: ProfileSnapshot["through"];
  readonly rootId: Task["id"];
  readonly tasks: readonly Task[];
  readonly byId: ReadonlyMap<Task["id"], Task>;
  readonly versions: ReadonlyMap<Task["id"], Task["version"]>;
  readonly edges: ReadonlySet<string>;
  readonly projectNames: ReadonlyMap<string, string>;
};

export type BatchDependSummaryCounts = {
  readonly added: number;
  readonly removed: number;
  readonly unchanged: number;
  readonly refused: number;
  readonly conflicts: number;
  readonly warnings: number;
};

export type BatchWarningView = {
  readonly message: string;
  readonly path: readonly Witness[];
};

export type BatchResultRowView =
  | {
      readonly kind: "applied";
      readonly outcome: "added" | "removed" | "unchanged";
      readonly label: string;
      readonly versionText: string;
      readonly warnings: readonly BatchWarningView[];
    }
  | {
      readonly kind: "refused";
      readonly role: FailureRole;
      readonly isConflict: boolean;
      readonly label: string;
      readonly message: string;
      readonly advice?: string;
      readonly witnesses: readonly Witness[];
      readonly loop: boolean;
      readonly currentVersion?: Task["version"];
    };

const MAX_BATCH_ITEMS = 1_000;

export const edgeKey = (dependentId: Task["id"], blockerId: Task["id"]) =>
  `${dependentId}>${blockerId}`;

function compareTaskOrder(a: Task, b: Task, rootId: Task["id"]): number {
  if (a.id === rootId && b.id !== rootId) return -1;
  if (b.id === rootId && a.id !== rootId) return 1;
  const byTitle = a.title.localeCompare(b.title);
  if (byTitle !== 0) return byTitle;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function captureBatchDependDrawn(
  snapshot: ProfileSnapshot,
  rootId: Task["id"],
): BatchDependDrawn {
  const byId = new Map(snapshot.tasks);
  const tasks = [...snapshot.tasks.values()].sort((a, b) =>
    compareTaskOrder(a, b, rootId),
  );
  const versions = new Map<Task["id"], Task["version"]>();
  for (const task of tasks) versions.set(task.id, task.version);
  const edges = new Set<string>();
  for (const edge of snapshot.dependencies.values()) {
    edges.add(edgeKey(edge.dependent_id, edge.blocker_id));
  }
  return {
    through: snapshot.through,
    rootId,
    tasks,
    byId,
    versions,
    edges,
    projectNames: new Map(
      snapshot.catalog.projects.map((project) => [project.id, project.name]),
    ),
  };
}

export function hasBatchDependDrifted(
  drawn: BatchDependDrawn,
  live: ProfileSnapshot,
  appliedThrough?: ProfileSnapshot["through"],
): boolean {
  if (appliedThrough) {
    return (
      appliedThrough.generation !== live.through.generation ||
      live.through.seq > appliedThrough.seq
    );
  }
  return (
    drawn.through.generation !== live.through.generation ||
    drawn.through.seq !== live.through.seq
  );
}

export function validateEdgeDraft(
  action: BatchEdgeAction,
  dependentId: Task["id"] | "",
  blockerId: Task["id"] | "",
  drawn: BatchDependDrawn,
  queueLength: number,
): { readonly ok: true } | { readonly ok: false; readonly error: string } {
  if (!dependentId || !drawn.byId.has(dependentId))
    return { ok: false, error: "Choose a dependent Task from the Profile." };
  if (!blockerId || !drawn.byId.has(blockerId))
    return { ok: false, error: "Choose a blocker Task from the Profile." };
  if (queueLength >= MAX_BATCH_ITEMS)
    return {
      ok: false,
      error: `At most ${MAX_BATCH_ITEMS} Dependency operations fit in one batch.`,
    };
  if (action !== "depend" && action !== "undepend")
    return { ok: false, error: "Choose add or remove." };
  return { ok: true };
}

export function retainValidQueueItems(
  items: readonly BatchEdgeDraftItem[],
  drawn: BatchDependDrawn,
): readonly BatchEdgeDraftItem[] {
  return items.filter(
    (item) =>
      drawn.byId.has(item.dependentId) && drawn.byId.has(item.blockerId),
  );
}

export function moveQueueItem(
  items: readonly BatchEdgeDraftItem[],
  index: number,
  delta: -1 | 1,
): readonly BatchEdgeDraftItem[] {
  const target = index + delta;
  if (
    index < 0 ||
    index >= items.length ||
    target < 0 ||
    target >= items.length
  )
    return items;
  const next = [...items];
  const current = next[index];
  const swap = next[target];
  if (!current || !swap) return items;
  next[index] = swap;
  next[target] = current;
  return next;
}

export function projectQueueVersions(
  drawn: BatchDependDrawn,
  items: readonly BatchEdgeDraftItem[],
): readonly (Task["version"] | undefined)[] {
  const versions = new Map(drawn.versions);
  const edges = new Set(drawn.edges);
  return items.map((item) => {
    const version = versions.get(item.dependentId);
    if (version === undefined) return undefined;
    const key = edgeKey(item.dependentId, item.blockerId);
    if (
      item.action === "depend" &&
      item.dependentId !== item.blockerId &&
      !edges.has(key)
    ) {
      edges.add(key);
      versions.set(item.dependentId, (version + 1) as Task["version"]);
    } else if (item.action === "undepend" && edges.has(key)) {
      edges.delete(key);
      versions.set(item.dependentId, (version + 1) as Task["version"]);
    }
    return version;
  });
}

export function buildBatchEdgeRequest(
  drawn: BatchDependDrawn,
  items: readonly BatchEdgeDraftItem[],
  dryRun: boolean,
):
  | { readonly ok: true; readonly request: BatchEdgeRequest }
  | { readonly ok: false; readonly error: string } {
  if (items.length === 0)
    return { ok: false, error: "Add at least one Dependency operation." };
  if (items.length > MAX_BATCH_ITEMS)
    return {
      ok: false,
      error: `At most ${MAX_BATCH_ITEMS} Dependency operations fit in one batch.`,
    };
  const versions = new Map(drawn.versions);
  const edges = new Set(drawn.edges);
  const requestItems: BatchEdgeRequest["items"][number][] = [];
  for (const item of items) {
    const version = versions.get(item.dependentId);
    if (version === undefined)
      return {
        ok: false,
        error: "Reload to refresh missing Task Versions before running.",
      };
    requestItems.push({
      action: item.action,
      dependent_id: item.dependentId,
      blocker_id: item.blockerId,
      from_version: version,
    });
    const key = edgeKey(item.dependentId, item.blockerId);
    // Track predicted edge mutations across items in the same batch from the drawn baseline.
    if (
      item.action === "depend" &&
      item.dependentId !== item.blockerId &&
      !edges.has(key)
    ) {
      edges.add(key);
      versions.set(item.dependentId, (version + 1) as Task["version"]);
    } else if (item.action === "undepend" && edges.has(key)) {
      edges.delete(key);
      versions.set(item.dependentId, (version + 1) as Task["version"]);
    }
  }
  return {
    ok: true,
    request: {
      items: requestItems,
      dry_run: dryRun,
    },
  };
}

export function summarizeBatchEdgeReport(
  report: BatchEdgeReport,
): BatchDependSummaryCounts {
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  let refused = 0;
  let conflicts = 0;
  let warnings = 0;
  for (const entry of report.results) {
    if ("result" in entry) {
      if (entry.result.outcome === "added") added++;
      else if (entry.result.outcome === "removed") removed++;
      else unchanged++;
      warnings += entry.result.warnings.length;
    } else {
      refused++;
      if (entry.error.code === "occ_conflict") conflicts++;
    }
  }
  return { added, removed, unchanged, refused, conflicts, warnings };
}

export function formatBatchEdgeSummary(report: BatchEdgeReport): string {
  const counts = summarizeBatchEdgeReport(report);
  const prefix = report.dry_run ? "Preview" : "Applied";
  const parts = [
    report.dry_run ? `${counts.added} would add` : `${counts.added} added`,
    report.dry_run
      ? `${counts.removed} would remove`
      : `${counts.removed} removed`,
    `${counts.unchanged} unchanged`,
    `${counts.refused} refused`,
  ];
  if (counts.warnings > 0)
    parts.push(
      `${counts.warnings} ${counts.warnings === 1 ? "warning" : "warnings"}`,
    );
  return `${prefix}: ${parts.join(", ")}.`;
}

export function presentBatchEdgeResult(
  entry: BatchEdgeReport["results"][number],
  dryRun: boolean,
  tasks: readonly Task[],
): BatchResultRowView {
  if ("result" in entry) {
    const { outcome, from_version, to_version, warnings } = entry.result;
    const label =
      outcome === "added"
        ? dryRun
          ? "Would add"
          : "Added"
        : outcome === "removed"
          ? dryRun
            ? "Would remove"
            : "Removed"
          : dryRun
            ? "No change"
            : "Unchanged";
    const versionText =
      from_version === to_version
        ? `v${from_version}`
        : `v${from_version} → v${to_version}`;
    return {
      kind: "applied",
      outcome,
      label,
      versionText,
      warnings: warnings.map((warning) => warningView(warning, tasks)),
    };
  }
  const { error } = entry;
  if (error.code === "occ_conflict") {
    return {
      kind: "refused",
      role: failureRole("conflict"),
      isConflict: true,
      label: "Conflict",
      message: `${error.message} Current Version: v${error.details.current_version}. Reload before retrying.`,
      witnesses: [],
      loop: false,
      currentVersion: error.details.current_version,
    };
  }
  if (
    error.code === "dependency_profile_mismatch" ||
    error.code === "dependency_cycle" ||
    error.code === "too_many_dependencies" ||
    error.code === "blocked"
  ) {
    const view = refusalView(error, tasks);
    return {
      kind: "refused",
      role: failureRole(view.kind),
      isConflict: false,
      label: "Refused",
      message: view.message,
      ...(view.advice === undefined ? {} : { advice: view.advice }),
      witnesses: view.witnesses,
      loop: view.loop,
    };
  }
  return {
    kind: "refused",
    role: failureRole("message"),
    isConflict: false,
    label: "Rejected",
    message: error.message,
    witnesses: [],
    loop: false,
  };
}

export function taskLabel(
  task: Task | undefined,
  projectNames: ReadonlyMap<string, string>,
  fallbackId: Task["id"],
): string {
  if (!task) return fallbackId;
  const project =
    task.project_id === null ? undefined : projectNames.get(task.project_id);
  const status = task.status === "cancelled" ? "Cancelled" : task.status;
  return `${task.title} (${status}${project ? ` · ${project}` : ""} · v${task.version})`;
}
