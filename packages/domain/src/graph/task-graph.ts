import type { ProfileId, TaskId } from "../entities/ids.ts";
import type { Task } from "../entities/task.ts";
import type {
  DependencyDecision,
  DependencyEdge,
  DependencyIntent,
} from "./dependency.ts";
import { dependencyOrder } from "./dependency-order.ts";
import { checkDependencyChange } from "./dependency-policy.ts";

type Adjacency = ReadonlyMap<TaskId, readonly TaskId[]>;
type GraphFacts = {
  readonly profile_id: ProfileId;
  readonly tasks: readonly Task[];
  readonly edges: readonly DependencyEdge[];
};
type DependencyChange =
  | Extract<DependencyDecision, { kind: "refused" }>
  | (Exclude<DependencyDecision, { kind: "refused" }> & {
      readonly graph: TaskGraph;
    });

const empty: readonly TaskId[] = Object.freeze([]);

function addNeighbor(
  index: Map<TaskId, TaskId[]>,
  id: TaskId,
  neighbor: TaskId,
) {
  const neighbors = index.get(id);
  if (neighbors) neighbors.push(neighbor);
  else index.set(id, [neighbor]);
}

function sortedNeighbors(index: Map<TaskId, TaskId[]>): Adjacency {
  return new Map(
    [...index].map(([id, ids]) => [
      id,
      Object.freeze([...new Set(ids)].sort()),
    ]),
  );
}

/** An immutable index of one Profile's visible Tasks and direct Dependencies. */
export class TaskGraph {
  readonly profile_id: ProfileId;
  readonly #tasks: ReadonlyMap<TaskId, Task>;
  readonly #upstream: Adjacency;
  readonly #downstream: Adjacency;

  private constructor(
    profile_id: ProfileId,
    tasks: ReadonlyMap<TaskId, Task>,
    upstream: Adjacency,
    downstream: Adjacency,
  ) {
    this.profile_id = profile_id;
    this.#tasks = tasks;
    this.#upstream = upstream;
    this.#downstream = downstream;
  }

  /** Build from committed facts. Hidden Tasks and their incident edges are omitted. */
  static from(input: GraphFacts): TaskGraph {
    const graph = TaskGraph.proposed(input);
    if (dependencyOrder(graph).length !== graph.#tasks.size) {
      throw new RangeError("Committed Dependencies contain a cycle");
    }
    return graph;
  }

  /** Index an Import proposal so its cycles can be reported to the caller. */
  static proposed(input: GraphFacts): TaskGraph {
    const { profile_id } = input;
    const tasks = new Map<TaskId, Task>();
    for (const task of input.tasks) {
      if (task.profile_id !== profile_id || task.deleted_at !== null) continue;
      if (tasks.has(task.id))
        throw new RangeError("Duplicate Task id in graph");
      tasks.set(task.id, task);
    }
    const upstream = new Map<TaskId, TaskId[]>();
    const downstream = new Map<TaskId, TaskId[]>();
    for (const edge of input.edges) {
      const { blocker_id, dependent_id } = edge;
      if (
        edge.profile_id !== profile_id ||
        !tasks.has(blocker_id) ||
        !tasks.has(dependent_id)
      )
        continue;
      addNeighbor(upstream, dependent_id, blocker_id);
      addNeighbor(downstream, blocker_id, dependent_id);
    }
    return new TaskGraph(
      profile_id,
      tasks,
      sortedNeighbors(upstream),
      sortedNeighbors(downstream),
    );
  }

  task(id: TaskId): Task | undefined {
    return this.#tasks.get(id);
  }

  tasks(): readonly Task[] {
    return [...this.#tasks.values()];
  }

  blockers(id: TaskId): readonly TaskId[] {
    return this.#upstream.get(id) ?? empty;
  }

  dependents(id: TaskId): readonly TaskId[] {
    return this.#downstream.get(id) ?? empty;
  }

  edges(): readonly DependencyEdge[] {
    return [...this.#tasks.keys()].sort().flatMap((dependent_id) =>
      this.blockers(dependent_id).map((blocker_id) => ({
        profile_id: this.profile_id,
        dependent_id,
        blocker_id,
      })),
    );
  }

  checkDependencyChange(intent: DependencyIntent): DependencyDecision {
    return checkDependencyChange(this, intent);
  }

  changeDependency(intent: DependencyIntent): DependencyChange {
    const decision = this.checkDependencyChange(intent);
    if (decision.kind === "refused") return decision;
    if (decision.kind === "unchanged") return { ...decision, graph: this };

    const { blocker_id, dependent_id } = decision.edge;
    const replace = (ids: readonly TaskId[], id: TaskId) =>
      Object.freeze(
        decision.kind === "added"
          ? [...ids, id].sort()
          : ids.filter((candidate) => candidate !== id),
      );
    return {
      ...decision,
      graph: new TaskGraph(
        this.profile_id,
        this.#tasks,
        new Map(this.#upstream).set(
          dependent_id,
          replace(this.blockers(dependent_id), blocker_id),
        ),
        new Map(this.#downstream).set(
          blocker_id,
          replace(this.dependents(blocker_id), dependent_id),
        ),
      ),
    };
  }

  /** Apply a committed Task fact. Use checkTaskStatusChange for proposed Status changes. */
  withTask(task: Task): TaskGraph {
    if (task.profile_id !== this.profile_id) {
      throw new RangeError("Task belongs to a different Profile");
    }
    if (task.deleted_at !== null) return this.withoutTask(task.id);
    return new TaskGraph(
      this.profile_id,
      new Map(this.#tasks).set(task.id, task),
      this.#upstream,
      this.#downstream,
    );
  }

  withoutTask(id: TaskId): TaskGraph {
    if (!this.#tasks.has(id)) return this;
    const tasks = new Map(this.#tasks);
    const upstream = new Map(this.#upstream);
    const downstream = new Map(this.#downstream);
    tasks.delete(id);
    upstream.delete(id);
    downstream.delete(id);
    for (const dependent of this.dependents(id)) {
      upstream.set(
        dependent,
        Object.freeze(
          this.blockers(dependent).filter((blocker) => blocker !== id),
        ),
      );
    }
    for (const blocker of this.blockers(id)) {
      downstream.set(
        blocker,
        Object.freeze(
          this.dependents(blocker).filter((dependent) => dependent !== id),
        ),
      );
    }
    return new TaskGraph(this.profile_id, tasks, upstream, downstream);
  }
}
