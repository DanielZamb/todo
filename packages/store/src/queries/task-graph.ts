import type { ProfileId } from "@todo/domain";
import {
  materializeDependencies,
  readDependencyRows,
} from "../projection/dependencies.ts";
import { materializeTasks, readVisibleTaskRows } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

export function readTaskGraph(reader: ReadLease, profile: ProfileId) {
  return reader.measureRead(
    {
      stage: "database",
      metadata: { operation: "tasks.graph", statement: "store.read" },
    },
    () => ({
      tasks: readVisibleTaskRows(reader, profile),
      edges: readDependencyRows(reader, profile),
    }),
  );
}

export function materializeTaskGraph(rows: ReturnType<typeof readTaskGraph>) {
  return {
    tasks: materializeTasks(rows.tasks),
    edges: materializeDependencies(rows.edges),
  };
}
