import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ProfileId } from "@todo/domain";
import { DiagnosticRequestId, DiagnosticTraceId } from "@todo/profiler";
import { createClient, type SpanObserver } from "../src/index.ts";

export async function proveLiveWrite(port: number, credential: string) {
  const trace_id = DiagnosticTraceId.make(randomUUID());
  const request_id = DiagnosticRequestId.make(randomUUID());
  const trace = { trace_id, request_id };
  const stages: string[] = [];
  const observe: SpanObserver = (span, joins) => {
    if (joins?.trace_id === trace_id && joins.request_id === request_id)
      stages.push(span.stage);
  };
  let writes = 0;
  let timing = false;
  const client = createClient({
    baseUrl: `http://127.0.0.1:${port}`,
    observe,
    async http(request) {
      const response = await fetch(request, { redirect: "error" });
      if (request.method !== "POST") return response;
      writes++;
      assert.equal(response.status, 200);
      timing =
        response.headers.get("server-timing")?.includes("todo-handler;dur=") ??
        false;
      await response.body?.cancel();
      throw new Error(
        "A real write's response was deliberately dropped after send",
      );
    },
  });
  const scope = client.setScope({
    credential,
    profile: ProfileId.make("alpha"),
  });
  await assert.rejects(
    scope.request(
      (api, profile) =>
        api.tasks.create({
          params: { profile },
          payload: { title: "One submitted write" },
        }),
      { trace },
    ),
    { code: "write_outcome_unknown", exitCode: 1 },
  );
  assert.equal(writes, 1);
  assert.equal(timing, true);
  const tasks = await scope.request((api, profile) =>
    api.tasks.list({ params: { profile }, query: {} }),
  );
  assert.deepEqual(
    tasks.map((task) => task.title),
    ["One submitted write"],
  );
  const task = tasks[0];
  assert.ok(task);
  const history = await scope.request((api, profile) =>
    api.reads.history({ params: { profile, task: task.id } }),
  );
  assert.deepEqual(
    history.map(({ outcome }) => outcome),
    ["committed"],
  );
  assert.deepEqual(stages, ["response_handoff"]);
  return trace;
}
