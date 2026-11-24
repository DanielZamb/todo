import { expect, it } from "@effect/vitest";
import { ProfileId, TaskId, Version } from "@todo/domain";
import {
  DiagnosticActionId,
  type DiagnosticEvent,
  DiagnosticRequestId,
  DiagnosticRunId,
  DiagnosticTraceId,
} from "@todo/profiler";
import { edited } from "../../contract/test/fixture/data.ts";
import {
  ClientFailure,
  createClient,
  createClientProfiler,
  type HttpHost,
  HttpRefusal,
  type RequestEvent,
  RequestNotSent,
  type RequestOptions,
  type RequestTrace,
  requestOutcome,
} from "../src/index.ts";
import { requestEvents } from "../src/request-events.ts";
import { afterDecode, heldReply, reply, submit } from "./intent-fixture.ts";
import { latch } from "./latch.ts";
import {
  frame,
  full,
  notFound,
  oldCursor,
  openFeed,
  setup,
  snapshotAt,
} from "./sync-fixture.ts";

const work = ProfileId.make("work");
const task = TaskId.make("task-1");
const origin = "http://fixture.invalid";
const traceIds = {
  trace_id: DiagnosticTraceId.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
  request_id: DiagnosticRequestId.make("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
  action_id: DiagnosticActionId.make("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
} as const;

const failure = (
  code: ConstructorParameters<typeof ClientFailure>[0]["code"],
) =>
  new ClientFailure(
    code === "invalid_args"
      ? { code, exitCode: 2 }
      : code === "auth_required"
        ? { code, exitCode: 3 }
        : { code, exitCode: 1 },
    code,
  );
const withStatus = (code: "invalid_response", httpStatus: number) =>
  new ClientFailure({ code, exitCode: 1, httpStatus }, code);

it.each([
  ["a 200", { status: 200 }, "completed"],
  ["a 201", { status: 201 }, "completed"],
  ["no status", {}, "completed"],
  [
    "a 409 refusal",
    { status: 409, error: new HttpRefusal(409, {}) },
    "conflicted",
  ],
  [
    "a 404 refusal",
    { status: 404, error: new HttpRefusal(404, {}) },
    "refused",
  ],
  [
    "a 403 refusal",
    { status: 403, error: new HttpRefusal(403, {}) },
    "refused",
  ],
  ["a 500 refusal", { status: 500, error: new HttpRefusal(500, {}) }, "failed"],
  ["a session that expired", { error: failure("auth_required") }, "refused"],
  [
    "a request the person cancelled",
    { error: failure("cancelled") },
    "cancelled",
  ],
  [
    "a result the Scope change dropped",
    { error: failure("stale_scope") },
    "superseded",
  ],
  [
    "a server that did not answer",
    { error: failure("server_required") },
    "unavailable",
  ],
  [
    "a server that answered and then broke",
    { status: 502, error: failure("server_required") },
    "failed",
  ],
  [
    "an undeclared 418",
    { status: 418, error: failure("invalid_response") },
    "refused",
  ],
  [
    "an undeclared 403 that carries its status",
    { error: withStatus("invalid_response", 403) },
    "refused",
  ],
  ["a 413", { status: 413, error: failure("request_too_large") }, "refused"],
  [
    "a 200 that does not match the contract",
    { status: 200, error: failure("invalid_response") },
    "failed",
  ],
  [
    "a major mismatch on a 200",
    { status: 200, error: failure("incompatible_contract") },
    "failed",
  ],
  [
    "a write whose outcome is unknown",
    { error: failure("write_outcome_unknown") },
    "failed",
  ],
  ["a runtime failure", { error: failure("runtime") }, "failed"],
  ["an encoding failure", { error: failure("invalid_args") }, "failed"],
  ["a foreign error", { error: new Error("boom") }, "failed"],
  [
    "a foreign error after the abort",
    { error: new Error("aborted"), aborted: true },
    "cancelled",
  ],
] as const)("ends %s as %s", (_name, input, outcome) => {
  expect(requestOutcome(input)).toBe(outcome);
});

function tracker(trace: RequestTrace | undefined = traceIds) {
  let clock = 100;
  const seen: (readonly [RequestEvent, RequestTrace])[] = [];
  const events = requestEvents(
    (event, joined) => {
      seen.push([event, joined]);
    },
    trace,
    () => clock,
  );
  return {
    events,
    seen,
    at(ms: number) {
      clock = ms;
    },
  };
}

it("sends started, headers, decode and finished in order, with their durations from the start", () => {
  const { events, seen, at } = tracker();
  at(100);
  events?.started("POST", "/profiles/work/tasks");
  at(104);
  events?.headers(200);
  at(105);
  const done = events?.decoding();
  at(107);
  done?.(true);
  at(110);
  events?.finished("completed");
  expect(seen.map(([event]) => event)).toEqual([
    { name: "request.started", method: "POST", operation: "tasks.write" },
    { name: "request.headers", duration_ms: 4, status: 200 },
    { name: "decode.finished", duration_ms: 2 },
    { name: "request.finished", duration_ms: 10, outcome: "completed" },
  ]);
  expect(new Set(seen.map(([, joined]) => joined))).toEqual(
    new Set([traceIds]),
  );
});

it("sends each event once and nothing before the start", () => {
  const { events, seen, at } = tracker();
  events?.headers(200);
  events?.decoding()?.(true);
  events?.finished("completed");
  expect(seen).toEqual([]);
  events?.started("GET", "/health");
  events?.started("GET", "/health");
  at(101);
  events?.headers(200);
  events?.headers(500);
  const done = events?.decoding();
  done?.(true);
  done?.(true);
  events?.finished("completed");
  events?.finished("failed");
  events?.headers(200);
  expect(seen.map(([event]) => event.name)).toEqual([
    "request.started",
    "request.headers",
    "decode.finished",
    "request.finished",
  ]);
});

it("reports a decode that completed and none that failed", () => {
  const { events, seen } = tracker();
  events?.started("GET", "/health");
  events?.decoding()?.(false);
  expect(seen.map(([event]) => event.name)).toEqual(["request.started"]);
});

it("has no events without an observer, a request id, a method of the vocabulary or a clock", () => {
  expect(requestEvents(undefined, traceIds)).toBeUndefined();
  expect(
    requestEvents(() => {}, { trace_id: traceIds.trace_id }),
  ).toBeUndefined();
  expect(requestEvents(() => {}, undefined)).toBeUndefined();
  const odd = tracker();
  odd.events?.started("TRACE", "/health");
  odd.events?.headers(200);
  odd.events?.finished("completed");
  expect(odd.seen).toEqual([]);
  for (const bad of [Number.NaN, -1]) {
    const seen: RequestEvent[] = [];
    const events = requestEvents(
      (event) => seen.push(event),
      traceIds,
      () => bad,
    );
    events?.started("GET", "/health");
    events?.finished("completed");
    expect(seen).toEqual([]);
  }
  const broken = requestEvents(
    () => {},
    traceIds,
    () => {
      throw new Error("no clock");
    },
  );
  expect(() => {
    broken?.started("GET", "/health");
    broken?.headers(200);
    broken?.decoding()?.(true);
    broken?.finished("completed");
  }).not.toThrow();
});

it("lets an observer that throws change nothing", () => {
  const events = requestEvents(
    () => {
      throw new Error("observer");
    },
    traceIds,
    () => 1,
  );
  expect(() => {
    events?.started("GET", "/health");
    events?.headers(200);
    events?.decoding()?.(true);
    events?.finished("completed");
  }).not.toThrow();
});

function fixture(http: HttpHost) {
  const seen: (readonly [RequestEvent, RequestTrace])[] = [];
  const client = createClient({
    baseUrl: origin,
    http,
    observeRequest: (event, joined) => seen.push([event, joined]),
  });
  const scope = client.setScope({ credential: "fixture-old", profile: work });
  const options = (signal?: AbortSignal): RequestOptions => ({
    ...(signal === undefined ? {} : { signal }),
    trace: traceIds,
  });
  return {
    seen,
    scope,
    options,
    show: (given: RequestOptions = options()) =>
      scope.request(
        (api, profile) => api.tasks.show({ params: { profile, task } }),
        given,
      ),
    transition: (given: RequestOptions = options()) =>
      scope.request(
        (api, profile) =>
          api.tasks.transition({
            params: { profile, task },
            payload: { action: "complete", from_version: Version.make(2) },
          }),
        given,
      ),
    names: () => seen.map(([event]) => event.name),
    events: () => seen.map(([event]) => event),
  };
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "X-Todo-Contract-Major": "1" } });
const conflict = {
  _tag: "Conflict",
  exit_code: 4,
  exit_meaning: "Conflict",
  latest: edited,
};
const started = (method: string, operation: string) => ({
  name: "request.started",
  method,
  operation,
});
const headed = (status: number) => ({
  name: "request.headers",
  duration_ms: expect.any(Number),
  status,
});
const finished = (outcome: string) => ({
  name: "request.finished",
  duration_ms: expect.any(Number),
  outcome,
});
const decoded = { name: "decode.finished", duration_ms: expect.any(Number) };

it("tells a read's journey: started, headers, decode, finished", async () => {
  const { show, events, seen } = fixture(async () => json(edited));
  await show();
  expect(events()).toEqual([
    started("GET", "tasks.show"),
    headed(200),
    decoded,
    finished("completed"),
  ]);
  expect(new Set(seen.map(([, joined]) => joined))).toEqual(
    new Set([traceIds]),
  );
});

it("names a write by its route", async () => {
  const { transition, events } = fixture(async () => json(edited));
  await transition();
  expect(events()[0]).toEqual(started("POST", "tasks.write"));
});

it("ends a 409 refusal as conflicted and does not report its decode", async () => {
  const { transition, events } = fixture(async () => json(conflict, 409));
  await expect(transition()).rejects.toBeInstanceOf(HttpRefusal);
  expect(events()).toEqual([
    started("POST", "tasks.write"),
    headed(409),
    finished("conflicted"),
  ]);
});

it("ends a declared 404 as refused", async () => {
  const { show, events } = fixture(async () => notFound());
  await expect(show()).rejects.toMatchObject({ status: 404 });
  expect(events()).toEqual([
    started("GET", "tasks.show"),
    headed(404),
    finished("refused"),
  ]);
});

it("ends an undeclared status as refused, with the status it had", async () => {
  const { show, events } = fixture(async () => json({ message: "x" }, 418));
  await expect(show()).rejects.toMatchObject({ code: "invalid_response" });
  expect(events()).toEqual([
    started("GET", "tasks.show"),
    headed(418),
    finished("refused"),
  ]);
});

it("ends a 200 that does not match the contract as failed", async () => {
  const { show, events } = fixture(async () =>
    json({ ...edited, version: "2" }),
  );
  await expect(show()).rejects.toMatchObject({ code: "invalid_response" });
  expect(events()).toEqual([
    started("GET", "tasks.show"),
    headed(200),
    finished("failed"),
  ]);
});

it("ends a request that never reached the server as unavailable, with no headers", async () => {
  const { show, events } = fixture(async () => {
    throw new Error("connection refused");
  });
  await expect(show()).rejects.toMatchObject({ code: "server_required" });
  expect(events()).toEqual([
    started("GET", "tasks.show"),
    finished("unavailable"),
  ]);
});

it("ends a write whose outcome is unknown as failed, but a write known not to have gone out as unavailable", async () => {
  const lost = fixture(async () => {
    throw new Error("socket closed");
  });
  await expect(lost.transition()).rejects.toMatchObject({
    code: "write_outcome_unknown",
  });
  expect(lost.events()).toEqual([
    started("POST", "tasks.write"),
    finished("failed"),
  ]);
  const unsent = fixture(async () => {
    throw new RequestNotSent();
  });
  await expect(unsent.transition()).rejects.toMatchObject({
    code: "server_required",
  });
  expect(unsent.events()).toEqual([
    started("POST", "tasks.write"),
    finished("unavailable"),
  ]);
});

it("ends a request the person cancelled as cancelled", async () => {
  const sent = latch<void>();
  const never = new Promise<Response>(() => {});
  const { show, events, options } = fixture(() => {
    sent.resolve();
    return never;
  });
  const controller = new AbortController();
  const result = show(options(controller.signal));
  await sent.promise;
  controller.abort();
  await expect(result).rejects.toMatchObject({ code: "cancelled" });
  expect(events()).toEqual([
    started("GET", "tasks.show"),
    finished("cancelled"),
  ]);
});

it("tells nothing of a request that does not carry a request id", async () => {
  const bare = fixture(async () => json(edited));
  await bare.show({ trace: { trace_id: traceIds.trace_id } });
  await bare.show({});
  expect(bare.seen).toEqual([]);
});

it("tells the journey of each request on its own request id", async () => {
  const first = fixture(async () => json(edited));
  const other = DiagnosticRequestId.make(
    "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  );
  await first.show();
  await first.show({ trace: { ...traceIds, request_id: other } });
  expect(first.seen.map(([, joined]) => joined.request_id)).toEqual([
    ...Array(4).fill(traceIds.request_id),
    ...Array(4).fill(other),
  ]);
});

const run = {
  run_id: DiagnosticRunId.make("99999999-9999-4999-8999-999999999999"),
  build_id: "dev",
  contract_id: "unknown",
  process_role: "electron.renderer",
  mode: "full",
  input_kind: "pointer",
  workload: "warm",
} as const;

function profiled() {
  const log: DiagnosticEvent[] = [];
  let clock = 10;
  const profiler = createClientProfiler({
    run,
    now: () => clock++,
    observe: (event) => log.push(event),
  });
  const client = createClient({
    baseUrl: origin,
    http: async () => json(edited),
    observe: profiler.observeSpan,
    observeRequest: profiler.observeRequest,
  });
  const scope = client.setScope({ credential: "fixture-old", profile: work });
  const show = (options: RequestOptions) =>
    scope.request(
      (api, profile) => api.tasks.show({ params: { profile, task } }),
      options,
    );
  return { log, profiler, show };
}

it("writes the events into the Interaction that sent the request", async () => {
  const { log, profiler, show } = profiled();
  const interaction = profiler.startInteraction({
    inventory_id: "I04",
    subtype: "viewSwitch",
  });
  const options = interaction.request();
  await show(options);
  const input = log.find((event) => event.name === "ui.input.observed");
  const request = log.filter(
    (event) =>
      event.name.startsWith("request.") || event.name === "decode.finished",
  );
  expect(request.map((event) => event.name)).toEqual([
    "request.started",
    "request.headers",
    "decode.finished",
    "request.finished",
  ]);
  for (const event of request) {
    expect(event.category).toEqual({
      inventory_id: "I04",
      subtype: "viewSwitch",
    });
    expect(event.trace_id).toBe(options.trace.trace_id);
    expect(event.action_id).toBe(options.trace.action_id);
    expect(event.request_id).toBe(options.trace.request_id);
    expect(event.parent_span_id).toBe(input?.span_id);
    expect(event.process_role).toBe("electron.renderer");
  }
  const sequence = log.map((event) => event.sequence);
  expect(sequence).toEqual([...sequence].sort((a, b) => a - b));
  expect(new Set(sequence).size).toBe(sequence.length);
});

it("does not give another action's request the Interaction", async () => {
  const { log, profiler, show } = profiled();
  const interaction = profiler.startInteraction({
    inventory_id: "I04",
    subtype: "viewSwitch",
  });
  const own = interaction.request();
  await show({
    trace: {
      ...own.trace,
      action_id: DiagnosticActionId.make(
        "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      ),
    },
  });
  const request = log.filter((event) => event.name.startsWith("request."));
  expect(request).toHaveLength(3);
  for (const event of request)
    expect(event.category).toEqual({
      inventory_id: "unknown",
      subtype: "unknown",
    });
});

it("keeps a feed out of the request events but not a write beside it", async () => {
  const seen: [RequestEvent, RequestTrace][] = [];
  const write = heldReply();
  const decodedWrite = latch<void>();
  const incoming = openFeed(frame(full({ generation: "G", seq: 10 })));
  const log: DiagnosticEvent[] = [];
  const profiler = createClientProfiler({
    run,
    observe(event) {
      log.push(event);
      if (event.name === "decode.finished") decodedWrite.resolve();
    },
  });
  const opening = profiler.startInteraction({
    inventory_id: "I03",
    subtype: "profileSwitch",
  });
  const initial = opening.request();
  const { sync } = setup(
    [incoming.respond, write.serve],
    { trace: initial.trace },
    undefined,
    profiler.observeSpan,
    (event, joined) => {
      seen.push([event, joined]);
      profiler.observeRequest(event, joined);
    },
  );
  try {
    await snapshotAt(sync, oldCursor);
    // The feed carries a request id and sends spans, but no request event.
    expect(seen).toEqual([]);
    const action = profiler.startInteraction({
      inventory_id: "C03",
      subtype: "edit",
    });
    const request = action.request();
    const intent = submit(sync, request);
    await write.started;
    write.release(reply(11));
    await afterDecode(decodedWrite.promise);
    expect(seen.map(([event]) => event.name)).toEqual([
      "request.started",
      "request.headers",
      "decode.finished",
      "request.finished",
    ]);
    expect(seen[0]?.[0]).toMatchObject({
      method: "PATCH",
      operation: "tasks.write",
    });
    expect(
      seen.every(
        ([, joined]) => joined.request_id === request.trace.request_id,
      ),
    ).toBe(true);
    void intent.result.catch(() => {});
    action.end("unavailable");
  } finally {
    opening.end("unavailable");
    sync.stop();
  }
});
