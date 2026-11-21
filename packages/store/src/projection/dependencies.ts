import { DependencyEdge, type ProfileId, type TaskId } from "@todo/domain";
import { Schema } from "effect";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";

const edgeRow = Schema.decodeUnknownSync(DependencyEdge);

export function readDependencies(reader: ReadLease, profile: ProfileId) {
  return materializeDependencies(readDependencyRows(reader, profile));
}

export function readDependencyRows(reader: ReadLease, profile: ProfileId) {
  return reader.all(
    "SELECT profile_id, dependent_id, blocker_id FROM task_dependencies WHERE profile_id = ?",
    profile,
  );
}

export function materializeDependencies(rows: readonly unknown[]) {
  return rows.map((row) => edgeRow(row));
}

export function readIncidentDependencies(
  reader: ReadLease,
  profile: ProfileId,
  id: TaskId,
) {
  return reader
    .all(
      `SELECT profile_id, dependent_id, blocker_id FROM task_dependencies WHERE profile_id = ? AND dependent_id = ?
     UNION
     SELECT profile_id, dependent_id, blocker_id FROM task_dependencies WHERE profile_id = ? AND blocker_id = ?
     ORDER BY dependent_id, blocker_id`,
      profile,
      id,
      profile,
      id,
    )
    .map((row) => edgeRow(row));
}

export function projectDependency(
  writer: WriteLease,
  outcome: "added" | "removed",
  { profile_id, dependent_id, blocker_id }: DependencyEdge,
) {
  const { changes } = writer.run(
    outcome === "added"
      ? "INSERT INTO task_dependencies(profile_id, dependent_id, blocker_id) VALUES (?, ?, ?)"
      : "DELETE FROM task_dependencies WHERE profile_id = ? AND dependent_id = ? AND blocker_id = ?",
    profile_id,
    dependent_id,
    blocker_id,
  );
  if (changes !== 1)
    throw new Error("Dependency projection did not change one row");
}

export function readBlockerDependencies(
  reader: ReadLease,
  profile: ProfileId,
  id: TaskId,
) {
  return reader
    .all(
      "SELECT profile_id, dependent_id, blocker_id FROM task_dependencies WHERE profile_id = ? AND dependent_id = ?",
      profile,
      id,
    )
    .map((row) => edgeRow(row));
}
