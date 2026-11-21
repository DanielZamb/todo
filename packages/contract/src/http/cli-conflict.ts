import type { Conflict } from "./errors.ts";

export const describeTaskConflict = (
  conflict: Pick<Conflict, "latest" | "exit_code" | "exit_meaning">,
) => ({
  code: "occ_conflict" as const,
  exit_code: conflict.exit_code,
  exit_meaning: conflict.exit_meaning,
  message: conflict.latest
    ? `stale Version; retry with --expected-version ${conflict.latest.version}`
    : "stale Version; read the Task and pass --expected-version",
});
