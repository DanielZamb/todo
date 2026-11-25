import type { ProfileId } from "@todo/domain";
import {
  materializeDependencies,
  readDependencyRows,
} from "../projection/dependencies.ts";
import { materializeTasks, readVisibleTaskRows } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { snapshotCacheForLease } from "./profile-snapshot-cache.ts";
import { readProfileSnapshot } from "./profile-snapshot-read.ts";

export function readTaskGraph(reader: ReadLease, profile: ProfileId) {
  return reader.measureRead(
    {
      stage: "database",
      metadata: { operation: "tasks.graph", statement: "store.read" },
    },
    () => {
      if (snapshotCacheForLease(reader) !== undefined) {
        const snapshot = readProfileSnapshot(reader, profile);
        return {
          cached: true as const,
          tasks: snapshot.tasks,
          edges: snapshot.dependencies,
        };
      }
      return {
        cached: false as const,
        tasks: readVisibleTaskRows(reader, profile),
        edges: readDependencyRows(reader, profile),
      };
    },
  );
}

export function materializeTaskGraph(rows: ReturnType<typeof readTaskGraph>) {
  return rows.cached
    ? { tasks: rows.tasks, edges: rows.edges }
    : {
        tasks: materializeTasks(rows.tasks),
        edges: materializeDependencies(rows.edges),
      };
}
