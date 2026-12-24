import type { DiagnosticRouteOperation } from "@todo/profiler";

/**
 * The route operation a request is, from its method and path: the `operation` of a `request.started` event (M6-8).
 * It is the vocabulary the server's Spans already use (`tasks.write` for a create, an edit, a transition and a delete; `history`
 * and `stream` for the reads and feeds that name no Task operation), so a client event and a server Span of one request name the
 * same operation. A route that matches none is `unmatched`, never a guess; the test over the OpenAPI document fails when a route
 * of the contract is left there.
 */
type Operation = (typeof DiagnosticRouteOperation)["Type"];
type Method = "GET" | "POST" | "PATCH" | "DELETE" | "PUT" | "HEAD" | "OPTIONS";

const profile = "/profiles/[^/]+";
const task = `${profile}/tasks/[^/]+`;
const routes: readonly (readonly [Method, string, Operation])[] = [
  ["GET", "/health", "health"],
  ["POST", "/auth/sessions", "auth"],
  ["DELETE", "/auth/session", "auth"],
  ["GET", "/auth/session", "auth"],
  ["POST", "/auth/tokens", "auth"],
  ["GET", "/auth/tokens", "auth"],
  ["DELETE", "/auth/tokens/[^/]+", "auth"],
  ["GET", "/diagnostics", "diagnostics"],
  ["GET", "/diagnostics/auth-rejections", "diagnostics"],
  ["POST", "/diagnostics/profiler/ingest", "profiler.ingest"],
  ["GET", "/diagnostics/profiler/runs", "profiler.runs"],
  ["GET", "/diagnostics/profiler/runs/[^/]+", "profiler.show"],
  ["GET", "/diagnostics/profiler/runs/[^/]+/export", "profiler.export"],
  ["GET", "/diagnostics/profiler/compare", "profiler.compare"],
  ["GET", "/profiles", "profiles"],
  ["GET", "/tasks/lookup", "profiles.lookup"],
  ["DELETE", profile, "profiles.delete"],
  ["GET", `${profile}/tasks`, "tasks.list"],
  ["POST", `${profile}/tasks`, "tasks.write"],
  ["GET", task, "tasks.show"],
  ["PATCH", task, "tasks.write"],
  ["DELETE", task, "tasks.write"],
  ["POST", `${task}/transition`, "tasks.write"],
  ["POST", `${task}/move`, "tasks.move"],
  ["POST", `${task}/copy`, "tasks.copy"],
  ["POST", `${task}/revert`, "tasks.revert"],
  ["POST", `${task}/purge`, "tasks.purge"],
  ["POST", `${profile}/series`, "tasks.createSeries"],
  ["PATCH", `${task}/series`, "tasks.editSeries"],
  ["PATCH", `${task}/recurrence`, "tasks.setRecurrence"],
  ["POST", `${task}/skip`, "tasks.skipOccurrence"],
  ["POST", `${task}/dependencies`, "tasks.depend"],
  ["POST", `${task}/dependencies/remove`, "tasks.undepend"],
  ["POST", `${profile}/dependencies/batch`, "tasks.batchDepend"],
  ["GET", `${task}/graph`, "tasks.graph"],
  ["POST", `${task}/attachments`, "tasks.attach"],
  ["POST", `${task}/attachments/detach`, "tasks.detach"],
  ["POST", `${task}/attachments/label`, "tasks.labelAttachment"],
  ["POST", `${task}/attachments/upload`, "tasks.uploadAttachment"],
  ["GET", `${task}/attachments/[^/]+/image`, "tasks.attachmentImage"],
  ["POST", `${profile}/attachments/batch`, "tasks.attachMany"],
  ["POST", `${profile}/batch-edit`, "tasks.batchEdit"],
  ["POST", `${profile}/import`, "tasks.importTasks"],
  ["GET", `${task}/history`, "history"],
  ["GET", `${task}/history/with-actors`, "history"],
  ["GET", `${profile}/projects`, "reads.projects"],
  ["GET", `${profile}/tags`, "reads.tags"],
  ["GET", `${profile}/catalog`, "reads.catalog"],
  ["GET", `${profile}/views/[^/]+`, "reads.view"],
  ["POST", `${profile}/quick-add/parse`, "reads.quickAdd"],
  ["GET", `${profile}/events`, "stream"],
  ["GET", `${profile}/patches`, "stream"],
  ["GET", "/snapshots", "snapshots"],
  ["POST", "/snapshots", "snapshots"],
  ["GET", "/snapshots/[^/]+", "snapshots"],
  ["POST", "/snapshots/[^/]+/restore", "snapshots"],
  ["POST", "/snapshots/prune", "snapshots"],
];
const compiled = routes.map(
  ([method, source, operation]) =>
    [method, new RegExp(`^${source}$`, "u"), operation] as const,
);

/** The operation of a request. `pathname` is the URL's own (percent-encoded, without the query). */
export function routeOperation(method: string, pathname: string): Operation {
  const upper = method.toUpperCase();
  for (const [verb, pattern, operation] of compiled)
    if (verb === upper && pattern.test(pathname)) return operation;
  return "unmatched";
}

/** Every (method, path pattern) the classifier knows, for the test over the contract. */
export const knownRoutes = routes.map(
  ([method, pattern, operation]) => ({ method, pattern, operation }) as const,
);
