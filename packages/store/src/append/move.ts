import type { Instant, ProfileId, Task } from "@todo/domain";
import type { Sequence } from "@todo/domain/history";
import type { Actor } from "../authority/actor.ts";
import { projectDependency } from "../projection/dependencies.ts";
import {
  projectDefinitions,
  type TaskDefinitions,
} from "../projection/task-definitions.ts";
import { readTaskNeighborhood } from "../projection/task-neighborhood.ts";
import { updateTask } from "../projection/tasks.ts";
import { readPublicPosition } from "../sqlite/generation.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import { storedTask } from "./facts.ts";
import { incidentRemoval } from "./incident-removal.ts";
import { record } from "./log.ts";
import type { AppendObservations } from "./observations.ts";

export function moveDeparture(
  before: Task,
  time: Instant,
  original_seq: typeof Sequence.Type | null,
) {
  return {
    move_id: crypto.randomUUID(),
    original_seq,
    occurred_at: time,
    kind: "TaskMovedOut",
    entity_version: 1,
    task: storedTask(before),
  } as const;
}

export function commitMove(
  writer: WriteLease,
  request: {
    readonly actor: Actor;
    readonly before: Task;
    readonly after: Task;
    readonly time: Instant;
    readonly original_seq: typeof Sequence.Type | null;
    readonly definitions?: TaskDefinitions;
    readonly addedDefinitions?: TaskDefinitions;
    readonly spans: AppendObservations;
  },
) {
  const { actor, before, after, time, original_seq, spans } = request;
  const { edges, versions, neighbors } = spans.phase(
    "graph",
    () => incidentRemoval(readTaskNeighborhood(writer, before), before, time),
    () => "completed",
  );
  return spans.phase(
    "projection",
    () => {
      const departure = moveDeparture(before, time, original_seq);
      record(writer, actor, {
        outcome: "committed",
        profile: before.profile_id,
        fromVersion: before.version,
        toVersion: null,
        event:
          edges.length === 0
            ? departure
            : {
                ...departure,
                entity_version: 2,
                dependencies: { added: [], removed: edges, versions },
              },
      });
      if (request.addedDefinitions)
        projectDefinitions(writer, request.addedDefinitions);
      for (const edge of edges) projectDependency(writer, "removed", edge);
      for (const neighbor of neighbors)
        updateTask(writer, neighbor.before, neighbor.after);
      updateTask(writer, before, after);
      const seq = record(writer, actor, {
        outcome: "committed",
        profile: after.profile_id,
        fromVersion: null,
        toVersion: after.version,
        event: {
          move_id: departure.move_id,
          original_seq,
          occurred_at: time,
          ...request.definitions,
          kind: "TaskMovedIn",
          entity_version: 1,
          task: storedTask(after),
        },
      });
      return {
        kind: "committed",
        task: after,
        position: readPublicPosition(writer, seq),
        profiles: [
          before.profile_id,
          after.profile_id,
        ] satisfies readonly ProfileId[],
        ...(edges.length > 0 && original_seq === null
          ? { removed_dependencies: edges, affected_versions: versions }
          : {}),
      } as const;
    },
    () => "completed",
  );
}
