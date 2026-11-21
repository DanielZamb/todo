import type { ProfileId } from "../entities/ids.ts";
import type { Task } from "../entities/task.ts";
import { compareNames } from "../task-order/name-collation.ts";

export function definitionSummaries<
  Definition extends {
    readonly id: string;
    readonly name: string;
    readonly profile_id: ProfileId;
  },
  Row extends Pick<Task, "status">,
>(
  profile: ProfileId,
  definitions: readonly Definition[],
  tasks: readonly Row[],
  ids: (task: Row) => readonly Definition["id"][],
) {
  const scoped = definitions.filter((row) => row.profile_id === profile);
  const counts = new Map(scoped.map(({ id }) => [id, 0]));
  for (const task of tasks) {
    for (const id of new Set(ids(task))) {
      const count = counts.get(id);
      if (count === undefined) throw new RangeError("Inconsistent Profile cut");
      if (task.status === "open") counts.set(id, count + 1);
    }
  }
  return scoped.sort(compareNames).map((definition) => ({
    ...definition,
    open_task_count: counts.get(definition.id) ?? 0,
  }));
}
