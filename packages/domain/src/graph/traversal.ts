import type { TaskId } from "../entities/ids.ts";

type Adjacent = (id: TaskId) => readonly TaskId[];
type Path = [TaskId, ...TaskId[]];

export function shortestPath(
  start: TaskId,
  target: TaskId,
  adjacent: Adjacent,
): Path | null {
  const queue = [start];
  const predecessor = new Map<TaskId, TaskId | null>([[start, null]]);
  for (const id of queue) {
    if (id === target) {
      const path: TaskId[] = [];
      for (
        let step: TaskId | null = id;
        step !== null && step !== start;
        step = predecessor.get(step) ?? null
      ) {
        path.push(step);
      }
      return [start, ...path.reverse()];
    }
    // The graph stores neighbors in c15's code-unit id order.
    for (const next of adjacent(id)) {
      if (predecessor.has(next)) continue;
      predecessor.set(next, id);
      queue.push(next);
    }
  }
  return null;
}

export function closedCycle(upstreamPath: Path): TaskId[] {
  const arrow = [...upstreamPath].reverse();
  const smallest = arrow.reduce(
    (min, id) => (id < min ? id : min),
    upstreamPath[0],
  );
  const pivot = arrow.indexOf(smallest);
  const rotated = [...arrow.slice(pivot), ...arrow.slice(0, pivot)];
  return [...rotated, ...rotated.slice(0, 1)];
}

export function walk(start: TaskId, adjacent: Adjacent): Set<TaskId> {
  const seen = new Set([start]);
  const queue = [start];
  for (const id of queue) {
    for (const next of adjacent(id)) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}
