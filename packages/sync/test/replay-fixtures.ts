import { Cursor, type Patch } from "@todo/contract";
import type { Task } from "@todo/domain";
import { OpLogEntry } from "@todo/domain/history";
import { Schema } from "effect";
import type { CutPosition, ProfileProjection } from "../src/index.ts";
import { at, profile } from "./fixtures.ts";

export const cursor = Schema.decodeUnknownSync(Cursor);
export const decodeEntry = Schema.decodeUnknownSync(OpLogEntry);

export function position(seq: number, token = `cut-${seq}`): CutPosition {
  return {
    cursor: cursor(token),
    through: { generation: "generation-A", seq },
  };
}

export function historyTask({ version, ...task }: Task) {
  return { ...task, entity_version: 1, row_version: version };
}

export function committed(
  seq: number,
  event: Record<string, unknown>,
  fields: Record<string, unknown> = {},
) {
  return decodeEntry({
    seq,
    actor: "fixture",
    profile: profile.id,
    from_version: null,
    to_version: null,
    outcome: "committed",
    reason: null,
    event: { occurred_at: at, entity_version: 1, ...event },
    ...fields,
  });
}

export const invisible = (seq: number) =>
  committed(seq, {
    kind: "AuthChanged",
    action: "append",
    credential_id: null,
  });

export function refused(seq: number) {
  return decodeEntry({
    seq,
    actor: "fixture",
    profile: profile.id,
    from_version: 1,
    to_version: null,
    outcome: "rejected",
    reason: "conflict",
    event: {
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: at,
      attempted_kind: "TaskEdited",
      task_id: "A",
      violations: [{ field: "event", received: "refused", code: "conflict" }],
    },
  });
}

/** Compare keyed collection values and exact Catalog orders. */
export function keyedProjection(view: ProfileProjection) {
  return {
    profile_id: view.profile_id,
    view_clock: view.view_clock,
    tasks: Object.fromEntries(view.tasks.map((row) => [row.id, row])),
    graph: Object.fromEntries(view.graph.map((row) => [row.task_id, row])),
    dependencies: Object.fromEntries(
      view.dependencies.map((row) => [dependencyKey(row), row]),
    ),
    catalog: view.catalog,
  };
}

function dependencyKey({
  dependent_id,
  blocker_id,
}: Patch["dependencies"]["added"][number]) {
  return JSON.stringify([dependent_id, blocker_id]);
}

// A test observer applies only the wire values. Catalog arrays keep their order.
export function observePatch(
  before: ReturnType<typeof keyedProjection>,
  patch: Patch,
): ReturnType<typeof keyedProjection> {
  const tasks = { ...before.tasks };
  const dependencies = { ...before.dependencies };
  const graph = { ...before.graph };
  for (const id of patch.tasks.removed) delete tasks[id];
  for (const row of patch.tasks.upserted) tasks[row.id] = row;
  for (const row of patch.dependencies.removed)
    delete dependencies[dependencyKey(row)];
  for (const row of patch.dependencies.added)
    dependencies[dependencyKey(row)] = row;
  for (const id of patch.graph.removed) delete graph[id];
  for (const row of patch.graph.upserted) graph[row.task_id] = row;
  return {
    profile_id: patch.profile_id,
    view_clock: patch.view_clock,
    tasks,
    dependencies,
    graph,
    catalog: patch.catalog ?? before.catalog,
  };
}
