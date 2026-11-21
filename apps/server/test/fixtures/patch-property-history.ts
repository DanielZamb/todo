import { CalendarDate, TaskId, Version } from "@todo/domain";
import type { TaskCommand } from "@todo/store";

export const seeds = [1, 23, 1337, 0xc0ffee] as const;
const energies = [1, 2, 3, 4, 5, null] as const;
const priorities = ["P1", "P2", "P3", "P4"] as const;
const ids = ["A", "B", "C", "D", "E", "F"].map((id) => TaskId.make(id));

export function generatedHistory(seed: number) {
  let state = seed >>> 0;
  function pick(length: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 16) % length;
  }
  const versions = new Map(ids.map((id) => [id, 1]));
  function advance(id: TaskId) {
    const version = versions.get(id);
    if (version === undefined) throw new Error(`Unknown Task ${id}`);
    versions.set(id, version + 1);
    return Version.make(version);
  }

  const edges: { dependent_id: TaskId; blocker_id: TaskId }[] = [];
  const create = ids.map((id, index): TaskCommand => {
    // Dependencies point only to earlier Tasks. F stays isolated for Delete.
    const depends_on =
      id === "F" ? [] : ids.slice(0, index).filter(() => pick(3) !== 0);
    for (const blocker_id of depends_on)
      edges.push({ dependent_id: id, blocker_id });
    const energy = energies[pick(energies.length)] ?? null;
    return {
      kind: "CreateTask",
      id,
      title: `${pick(30)} ${id}`,
      ...(energy === null ? {} : { energy }),
      priority: priorities[pick(priorities.length)] ?? "P3",
      ...(pick(2)
        ? { due_at: { kind: "date", date: CalendarDate.make("2026-11-21") } }
        : {}),
      project_name: pick(2) ? "Orchard" : "Studio",
      tag_names: [pick(2) ? "desk" : "phone"],
      depends_on,
    };
  });

  const mix: TaskCommand[] = [];
  for (let index = 0; index < 4; index++) {
    const id = TaskId.make(String.fromCharCode(65 + pick(5)));
    mix.push({
      kind: "EditTask",
      id,
      expectedVersion: advance(id),
      changes: { title: `Revised ${index} ${id}` },
    });
  }
  const edge = edges[pick(edges.length)];
  if (!edge) throw new Error(`Seed ${seed} generated no Dependency`);
  mix.push(
    {
      kind: "RemoveDependency",
      ...edge,
      expectedVersion: advance(edge.dependent_id),
    },
    {
      kind: "AddDependency",
      ...edge,
      expectedVersion: advance(edge.dependent_id),
    },
  );

  // Close Tasks in blocker-first order and reopen in the reverse order.
  for (const id of ids.slice(0, 3)) {
    mix.push({
      kind: "TransitionTask",
      id,
      action: pick(2) ? "complete" : "cancel",
      expectedVersion: advance(id),
    });
  }
  for (const id of ids.slice(0, 3).reverse()) {
    mix.push({
      kind: "TransitionTask",
      id,
      action: "reopen",
      expectedVersion: advance(id),
    });
  }
  const id = TaskId.make("F");
  for (const count of [3, 5]) {
    mix.push({
      kind: "SetRecurrence",
      id,
      expectedVersion: advance(id),
      changes: {},
      recurrence: {
        dtstart: { kind: "date", date: CalendarDate.make("2026-11-21") },
        rrule: `FREQ=DAILY;COUNT=${count}`,
        exdate: [],
      },
    });
  }
  mix.push({ kind: "DeleteTask", id, expectedVersion: advance(id) });
  return [...create, ...mix];
}
