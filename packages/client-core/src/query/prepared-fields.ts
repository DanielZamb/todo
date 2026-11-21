import {
  fieldWords,
  type PreparedField,
  type Task,
  type TaskId,
} from "@todo/domain";
import { queryCheckpoint } from "./checkpoint.ts";

const fields = ["title", "description"] as const;
type Field = (typeof fields)[number];
type Entry = { readonly source: string; readonly prepared: PreparedField };
const defaultLimits = {
  fields: 4096,
  sourceUnits: 512,
  preparedUnits: 262_144,
};

export function createPreparedFields(limits = defaultLimits) {
  const entries = new Map<string, Entry>();
  let units = 0;
  const key = (id: TaskId, field: Field) => `${field}:${id}`;
  function remove(id: string) {
    const old = entries.get(id);
    if (!old) return;
    units -= old.prepared.preparedUnits;
    entries.delete(id);
  }

  return {
    get(task: Task, field: Field) {
      const entry = entries.get(key(task.id, field));
      return entry?.source === task[field] ? entry.prepared : undefined;
    },
    clear() {
      entries.clear();
      units = 0;
    },
    discard(ids: readonly TaskId[]) {
      for (const id of ids) for (const field of fields) remove(key(id, field));
    },
    async prepare(tasks: readonly Task[], signal: AbortSignal) {
      const checkpoint = queryCheckpoint(signal);
      for (const task of tasks) {
        const wait = checkpoint();
        if (wait) await wait;
        signal.throwIfAborted();
        for (const field of fields) {
          const source = task[field];
          const id = key(task.id, field);
          if (entries.get(id)?.source === source) continue;
          remove(id);
          if (!source || source.length > limits.sourceUnits) continue;
          if (entries.size >= limits.fields || units >= limits.preparedUnits)
            continue;
          const steps = fieldWords(source);
          let step = steps.next();
          while (!step.done) step = steps.next();
          const prepared = step.value;
          if (units + prepared.preparedUnits > limits.preparedUnits) continue;
          entries.set(id, { source, prepared });
          units += prepared.preparedUnits;
        }
      }
    },
  };
}
