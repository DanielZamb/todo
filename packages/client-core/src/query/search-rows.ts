import {
  matchTaskSearchSteps,
  parseTaskSearch,
  type Task,
  type TaskSearchExecution,
} from "@todo/domain";
import { queryCheckpoint } from "./checkpoint.ts";
import type { createPreparedFields } from "./prepared-fields.ts";
import type { TaskQueryRow } from "./types.ts";

export async function searchRows({
  tasks,
  text,
  prepared,
  execution,
  signal,
}: {
  readonly tasks: readonly Task[];
  readonly text: string;
  readonly prepared: ReturnType<typeof createPreparedFields>;
  readonly execution: TaskSearchExecution;
  readonly signal: AbortSignal;
}): Promise<readonly TaskQueryRow[]> {
  const clauses = parseTaskSearch(text);
  const checkpoint = queryCheckpoint(signal);
  const rows: TaskQueryRow[] = [];
  for (const task of tasks) {
    const steps = matchTaskSearchSteps(
      {
        title: prepared.get(task, "title") ?? task.title,
        description: prepared.get(task, "description") ?? task.description,
      },
      clauses,
      execution,
    );
    try {
      let step = steps.next();
      while (!step.done) {
        const wait = checkpoint();
        if (wait) await wait;
        step = steps.next();
      }
      if (step.value.accepted)
        rows.push({ ...task, search_matches: step.value.matches });
    } finally {
      steps.return({ accepted: false, matches: [] });
    }
    const wait = checkpoint();
    if (wait) await wait;
  }
  return rows;
}
