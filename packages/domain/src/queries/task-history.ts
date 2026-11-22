import type { TaskId } from "../entities/ids.ts";
import type { OpLogEntry } from "../history/entries.ts";

/**
 * The server binds the authorized Profile and Read cut before invoking History.
 * `Entry` is the shape the read produces: candidate 15's entry, or one that
 * also says who acted.
 */
export type TaskHistoryRead<Entry = OpLogEntry> = (
  id: TaskId,
) => readonly Entry[];

export function taskHistory<Entry = OpLogEntry>(
  id: TaskId,
  read: TaskHistoryRead<Entry>,
) {
  return read(id);
}
