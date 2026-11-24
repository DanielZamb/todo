import type { DependencyEdge, ProfileId, Task, TaskId } from "@todo/domain";
import type { ReadLease } from "../sqlite/transactions.ts";
import { materializeDependencies } from "./dependencies.ts";
import { materializeTasks } from "./tasks.ts";

/** Visible Tasks and internal edges of the upstream subgraph reachable from a seed set. */
export interface UpstreamSubgraph {
  readonly tasks: readonly Task[];
  readonly edges: readonly DependencyEdge[];
}

interface SubgraphRow {
  readonly row_kind: string;
  readonly payload: string | null;
  readonly dependent_id: string | null;
  readonly blocker_id: string | null;
}

/**
 * Returns SQL loading only the visible Tasks upstream of `seedCount` seed IDs
 * within one Profile, plus all Dependency edges between them.
 *
 * The outer `SELECT` keeps the query within `ReadLease.all`'s `/^\s*SELECT\b/i`
 * contract, while `CROSS JOIN` locks join order so SQLite drives every step
 * from `reachable` via `tasks_id_profile` / `task_dependencies` PK seeks even
 * when `sqlite_stat1` statistics are absent.
 */
export function upstreamSubgraphSql(seedCount: number): string {
  if (!Number.isInteger(seedCount) || seedCount < 1) {
    throw new RangeError(
      `Expected positive integer seedCount for upstream subgraph query, got ${seedCount}`,
    );
  }
  const placeholders = Array.from({ length: seedCount }, () => "?").join(", ");
  return `SELECT row_kind, payload, dependent_id, blocker_id FROM (
  WITH RECURSIVE
    reachable(id) AS (
      SELECT t.id
      FROM tasks t
      WHERE t.profile_id = ? AND t.id IN (${placeholders}) AND json_extract(t.payload, '$.deleted_at') IS NULL
      UNION
      SELECT t.id
      FROM reachable r
      CROSS JOIN task_dependencies d ON d.profile_id = ? AND d.dependent_id = r.id
      CROSS JOIN tasks t ON t.id = d.blocker_id AND t.profile_id = ?
      WHERE json_extract(t.payload, '$.deleted_at') IS NULL
    )
  SELECT 'task' AS row_kind, t.payload AS payload, NULL AS dependent_id, NULL AS blocker_id
  FROM reachable r
  CROSS JOIN tasks t ON t.id = r.id AND t.profile_id = ?
  UNION ALL
  SELECT 'edge' AS row_kind, NULL AS payload, d.dependent_id, d.blocker_id
  FROM reachable r
  CROSS JOIN task_dependencies d ON d.profile_id = ? AND d.dependent_id = r.id
)`;
}

/**
 * Minimal query for dependency removal: loads only the two visible endpoint
 * Tasks and checks the single direct edge `(profile_id, dependent_id, blocker_id)`
 * without graph recursion.
 */
export const directDependencySubgraphSql = `SELECT 'task' AS row_kind, payload, NULL AS dependent_id, NULL AS blocker_id
FROM tasks
WHERE profile_id = ? AND id IN (?, ?) AND json_extract(payload, '$.deleted_at') IS NULL
UNION ALL
SELECT 'edge' AS row_kind, NULL AS payload, dependent_id, blocker_id
FROM task_dependencies
WHERE profile_id = ? AND dependent_id = ? AND blocker_id = ?`;

function materializeSubgraph(
  profile: ProfileId,
  rows: readonly unknown[],
): UpstreamSubgraph {
  const taskRows: Array<{ readonly payload: string }> = [];
  const rawEdges: Array<{
    readonly dependent_id: string;
    readonly blocker_id: string;
  }> = [];
  for (const entry of rows) {
    const row = entry as SubgraphRow;
    if (row.row_kind === "task") {
      if (row.payload === null) {
        throw new Error("Upstream subgraph task row missing payload");
      }
      taskRows.push({ payload: row.payload });
    } else if (row.row_kind === "edge") {
      if (row.dependent_id === null || row.blocker_id === null) {
        throw new Error("Upstream subgraph edge row missing endpoints");
      }
      rawEdges.push({
        dependent_id: row.dependent_id,
        blocker_id: row.blocker_id,
      });
    } else {
      throw new Error(
        `Unexpected upstream subgraph row kind: ${String(row.row_kind)}`,
      );
    }
  }
  const tasks = materializeTasks(taskRows);
  const visibleIds = new Set<string>(tasks.map((task) => task.id));
  const edgeRows = rawEdges
    .filter(
      (edge) =>
        visibleIds.has(edge.dependent_id) && visibleIds.has(edge.blocker_id),
    )
    .map((edge) => ({
      profile_id: profile,
      dependent_id: edge.dependent_id,
      blocker_id: edge.blocker_id,
    }));
  return {
    tasks,
    edges: materializeDependencies(edgeRows),
  };
}

/** Loads only the visible Tasks and internal edges reachable upstream from `seeds`. */
export function readUpstreamSubgraph(
  reader: ReadLease,
  profile: ProfileId,
  seeds: readonly TaskId[],
): UpstreamSubgraph {
  const unique = [...new Set(seeds)];
  if (unique.length === 0) return { tasks: [], edges: [] };
  return materializeSubgraph(
    profile,
    reader.all(
      upstreamSubgraphSql(unique.length),
      profile,
      ...unique,
      profile,
      profile,
      profile,
      profile,
    ),
  );
}

/** Loads only the endpoint Tasks and optional direct edge needed to evaluate removal. */
export function readDirectDependencySubgraph(
  reader: ReadLease,
  profile: ProfileId,
  dependentId: TaskId,
  blockerId: TaskId,
): UpstreamSubgraph {
  return materializeSubgraph(
    profile,
    reader.all(
      directDependencySubgraphSql,
      profile,
      dependentId,
      blockerId,
      profile,
      dependentId,
      blockerId,
    ),
  );
}
