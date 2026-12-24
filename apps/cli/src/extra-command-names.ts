/**
 * Registered CLI commands whose surface operations are live without a matching `@todo/profiler` client vocabulary subtype yet.
 * Kept separate from `command-names.ts` so `census.tsv` stays 1:1 with `commandNames`.
 */
export const extraCommandNames: readonly string[] = [
  "catalog",
  "profile.create",
  "profile.use",
  "token.issue",
  "token.list",
  "token.revoke",
  "upload-attachment",
  "attachment-image",
  "skip",
  "server.status",
  "server.install",
  "server.update",
  "server.repair",
  "server.restart",
  "server.uninstall",
  "diagnostics.rejections",
  "diagnostics.import",
  "diagnostics.runs",
  "diagnostics.show",
  "diagnostics.export",
  "diagnostics.compare",
  "profiler.ingest",
  "profiler.runs",
  "profiler.show",
  "profiler.export",
  "profiler.compare",
];
