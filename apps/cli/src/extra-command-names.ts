/**
 * Registered CLI commands whose operations are live without a matching `@todo/profiler` client vocabulary subtype (`C01`–`C08`).
 * Kept separate from `command-names.ts` so `census.tsv` remains 1:1 with `commandNames`.
 */
export const extraCommandNames: readonly string[] = [
  "server.status",
  "server.install",
  "server.update",
  "server.repair",
  "server.restart",
  "server.uninstall",
];
