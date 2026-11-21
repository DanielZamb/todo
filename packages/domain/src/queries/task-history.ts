import type { TaskId } from "../entities/ids.ts";
import type { OpLogEntry } from "../history/entries.ts";

/** The server binds the authorized Profile and Read cut before invoking History. */
export type TaskHistoryRead = (id: TaskId) => readonly OpLogEntry[];

export function taskHistory(id: TaskId, read: TaskHistoryRead) {
  return read(id);
}
