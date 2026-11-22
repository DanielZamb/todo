import { createClient, type RequestOptions } from "@todo/client-core";
import { Task } from "@todo/contract";
import { DiagnosticRequestId, DiagnosticTraceId } from "@todo/profiler";
import { createHttp } from "../../../packages/client-core/src/http.ts";

const identity = {
  credential: "fixture-only",
  profile: Task.fields.profile_id.make("work"),
};
const task = Task.fields.id.make("task-1");
const from_version = Task.fields.version.make(2);
export const trace = {
  trace_id: DiagnosticTraceId.make("8fe81381-9f36-4908-a30b-0dea24f68efc"),
  request_id: DiagnosticRequestId.make("080fdd26-9bd1-4b60-88a8-a23f190cd070"),
};
export function transportCalls(origin: string) {
  const config = { baseUrl: origin };
  const scope = createClient(config).setScope(identity);
  const boundary = createHttp(config);
  async function raw(method: "HEAD" | "PUT", options: RequestOptions) {
    const signal = AbortSignal.timeout(3000);
    const response = await boundary.exchange(
      new Request(`${origin}/fixture`, {
        method,
        ...(method === "PUT" && {
          body: JSON.stringify({ marker: "inert", from_version: 2 }),
          headers: { "Content-Type": "application/json" },
        }),
      }),
      identity,
      { signal, assertCurrent: () => signal.throwIfAborted() },
      options,
    );
    return method === "PUT" ? response.json() : response.status;
  }
  return {
    GET: (options: RequestOptions = {}) =>
      scope.request(
        (api, profile) => api.tasks.show({ params: { profile, task } }),
        options,
      ),
    HEAD: (options: RequestOptions = {}) => raw("HEAD", options),
    PUT: (options: RequestOptions = {}) => raw("PUT", options),
    DELETE: (options: RequestOptions = {}) =>
      scope.request(
        (api, profile) =>
          api.tasks.delete({
            params: { profile, task },
            query: { from_version, dry_run: true },
          }),
        options,
      ),
    PATCH: (options: RequestOptions = {}) =>
      scope.request(
        (api, profile) =>
          api.tasks.edit({
            params: { profile, task },
            payload: { from_version, changes: { title: "inert" } },
          }),
        options,
      ),
    POST: (options: RequestOptions = {}) =>
      scope.request(
        (api, profile) =>
          api.tasks.create({
            params: { profile },
            payload: { title: "inert" },
          }),
        options,
      ),
  };
}
