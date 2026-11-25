import { expect, it } from "@effect/vitest";
import { ProfileId, QuickAddInput, TaskId, Version } from "@todo/domain";
import { DiagnosticRequestId, DiagnosticTraceId } from "@todo/profiler";
import { Effect, Schema } from "effect";
import {
  actedHistory,
  edited,
  history,
} from "../../contract/test/fixture/data.ts";
import {
  attachResponseBytes,
  createClient,
  type HttpHost,
  HttpRefusal,
  RequestNotSent,
} from "../src/index.ts";

const work = ProfileId.make("work");
const home = ProfileId.make("home");
const task = TaskId.make("task-1");
const origin = "http://fixture.invalid";
const health = {
  service: "todo-server",
  contract: "0000000000000000000000000000000000000000000000000000000000000000",
  build: "dev",
  contract_major: 1,
};

function json(body: unknown, status = 200, major = "1") {
  return Response.json(body, {
    status,
    headers: { "X-Todo-Contract-Major": major },
  });
}

function fixture(http: HttpHost) {
  const client = createClient({ baseUrl: origin, http });
  const scope = client.setScope({ credential: "fixture-old", profile: work });
  return {
    client,
    scope,
    show: (signal?: AbortSignal) =>
      scope.request(
        (api, profile) => api.tasks.show({ params: { profile, task } }),
        signal ? { signal } : {},
      ),
    transition: (signal?: AbortSignal) =>
      scope.request(
        (api, profile) =>
          api.tasks.transition({
            params: { profile, task },
            payload: { action: "complete", from_version: Version.make(2) },
          }),
        signal ? { signal } : {},
      ),
  };
}

it("accepts a changed fingerprint and a full build identity within major 1", async () => {
  const { scope } = fixture(async (request) => {
    expect(request.url).toBe("http://fixture.invalid/health");
    return json({
      ...health,
      build: "0123456789abcdef0123456789abcdef01234567",
      additional: true,
    });
  });
  await expect(scope.request((api) => api.system.health())).resolves.toEqual({
    service: "todo-server",
    contract:
      "0000000000000000000000000000000000000000000000000000000000000000",
    build: "0123456789abcdef0123456789abcdef01234567",
    contract_major: 1,
  });
});

it("refuses an HTTP 200 whose health body reports another major", async () => {
  const { scope } = fixture(async () => json({ ...health, contract_major: 7 }));
  await expect(
    scope.request((api) => api.system.health()),
  ).rejects.toMatchObject({
    code: "incompatible_contract",
    message:
      "Todo contract major mismatch: client expects 1, server reports 7.",
  });
});

it("refuses a health build abbreviated to eight characters", async () => {
  const { scope } = fixture(async () => json({ ...health, build: "01234567" }));
  await expect(
    scope.request((api) => api.system.health()),
  ).rejects.toMatchObject({
    code: "invalid_response",
    message: "The Todo build must be a full Git SHA or dev.",
  });
});

it("decodes a regular response with the generated Task schema", async () => {
  const { show } = fixture(async (request) => {
    expect(request.url).toBe(
      "http://fixture.invalid/profiles/work/tasks/task-1",
    );
    expect(request.headers.get("authorization") === "Bearer fixture-old").toBe(
      true,
    );
    return json({ ...edited, future: "ignored" });
  });
  await expect(show()).resolves.toEqual(edited);
});

it("keeps the schema-decoded refusal and its status", async () => {
  const { transition } = fixture(async () =>
    json(
      {
        _tag: "Conflict",
        exit_code: 4,
        exit_meaning: "Conflict",
        latest: edited,
      },
      409,
    ),
  );
  await expect(transition()).rejects.toMatchObject({
    status: 409,
    body: {
      exit_code: 4,
      exit_meaning: "Conflict",
      latest: { version: 2, title: "Edited Task" },
    },
  });
});

it.each([
  [200, { ...edited, version: "2" }],
  [403, { _tag: "Forbidden", message: "denied", exit_code: 2 }],
  [418, { message: "undeclared status" }],
])(
  "refuses HTTP %i with an undeclared status or body",
  async (status, body) => {
    const { show } = fixture(async () => json(body, status));
    await expect(show()).rejects.toMatchObject({
      code: "invalid_response",
      exitCode: 1,
    });
  },
);

it.each([null, "7"])(
  "checks a non-413 error's major before touching its body (%j)",
  async (major) => {
    let read = false;
    const body = new ReadableStream(
      {
        pull(controller) {
          read = true;
          controller.enqueue(new TextEncoder().encode("{}"));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const { show } = fixture(
      async () =>
        new Response(body, {
          status: 404,
          ...(major === null
            ? {}
            : { headers: { "X-Todo-Contract-Major": major } }),
        }),
    );
    await expect(show()).rejects.toMatchObject({
      code: "incompatible_contract",
      message: `Todo contract major mismatch: client expects 1, server reports ${major ?? "missing"}.`,
    });
    expect(read).toBe(false);
  },
);

it.each(["1", null, "7"])(
  "classifies HTTP 413 first with major header %j",
  async (major) => {
    const { transition } = fixture(
      async () =>
        new Response(null, {
          status: 413,
          ...(major === null
            ? {}
            : { headers: { "X-Todo-Contract-Major": major } }),
        }),
    );
    await expect(transition()).rejects.toMatchObject({
      code: "request_too_large",
      exitCode: 1,
      message: "The Todo request is too large.",
    });
  },
);

it.each(["sign-out", "credential replacement", "Profile replacement"])(
  "fences late headers after %s even if the host ignores abort",
  async (change) => {
    const sent = latch<Request>();
    const late = latch<Response>();
    const bodyClosed = latch<void>();
    const { client, scope, show } = fixture(async (request) => {
      if (
        request.headers.get("authorization") === "Bearer fixture-old" &&
        request.url.includes("/work/")
      ) {
        sent.resolve(request);
        return late.promise;
      }
      return json({ ...edited, title: "Replacement" });
    });
    let published = "none";
    const old = show().then((value) => {
      published = value.title;
    });
    const refusal = expect(old).rejects.toMatchObject({ code: "stale_scope" });
    const outgoing = await sent.promise;
    expect(outgoing.url).toBe(
      "http://fixture.invalid/profiles/work/tasks/task-1",
    );
    if (change === "sign-out") client.signOut();
    const replacement = client.setScope({
      credential:
        change === "Profile replacement" ? "fixture-old" : "fixture-new",
      profile: change === "Profile replacement" ? home : work,
    });
    expect(outgoing.signal.aborted).toBe(true);
    late.resolve(
      new Response(
        new ReadableStream({
          cancel() {
            bodyClosed.resolve();
          },
        }),
        { headers: { "X-Todo-Contract-Major": "1" } },
      ),
    );
    await refusal;
    await bodyClosed.promise;
    expect(
      scope.commit(() => {
        published = "stale";
      }),
    ).toBe(false);
    const current = await replacement.request((api, profile) =>
      api.tasks.show({ params: { profile, task } }),
    );
    expect(
      replacement.commit(() => {
        published = current.title;
      }),
    ).toBe(true);
    expect(published).toBe("Replacement");
  },
);

it("invalidates after the body is decoded and before asynchronous delivery", async () => {
  const client = createClient({
    baseUrl: origin,
    http: async () => json(edited),
    observe(sample) {
      if (sample.stage === "decode") client.signOut();
    },
  });
  const scope = client.setScope({ credential: "fixture", profile: work });
  await expect(
    scope.request((api, profile) =>
      api.tasks.show({ params: { profile, task } }),
    ),
  ).rejects.toMatchObject({ code: "stale_scope" });
});

it("cancels an interrupted read while headers are already available", async () => {
  const started = latch<void>();
  const released = latch<void>();
  const controller = new AbortController();
  const { show } = fixture(
    async () =>
      new Response(
        new ReadableStream(
          {
            pull() {
              started.resolve();
            },
            cancel() {
              released.resolve();
            },
          },
          { highWaterMark: 0 },
        ),
        {
          headers: {
            "Content-Type": "application/json",
            "X-Todo-Contract-Major": "1",
          },
        },
      ),
  );
  const pending = show(controller.signal);
  const refusal = expect(pending).rejects.toMatchObject({ code: "cancelled" });
  await started.promise;
  controller.abort();
  await refusal;
  await released.promise;
});

it("reports a write the host can prove did not leave the process", async () => {
  const { transition } = fixture(async () => {
    throw new RequestNotSent();
  });
  await expect(transition()).rejects.toMatchObject({
    code: "server_required",
    exitCode: 1,
    message: "Could not reach the Todo server.",
  });
});

it("keeps a lost write response after send unknown and refuses an Effect retry", async () => {
  let sends = 0;
  const { scope } = fixture(async (request) => {
    sends++;
    expect(request.method).toBe("POST");
    expect(await request.json()).toEqual({
      from_version: 2,
      action: "complete",
    });
    throw new Error("connection lost");
  });
  await expect(
    scope.request((api, profile) =>
      api.tasks
        .transition({
          params: { profile, task },
          payload: { action: "complete", from_version: Version.make(2) },
        })
        .pipe(
          Effect.catch((error) =>
            Effect.andThen(
              api.tasks
                .transition({
                  params: { profile, task },
                  payload: {
                    action: "complete",
                    from_version: Version.make(2),
                  },
                })
                .pipe(Effect.ignore),
              Effect.fail(error),
            ),
          ),
        ),
    ),
  ).rejects.toMatchObject({
    code: "write_outcome_unknown",
    exitCode: 1,
    message:
      "The server may have applied this command. Inspect History before retrying.",
  });
  expect(sends).toBe(1);
});

it("keeps a cancelled submitted write unknown", async () => {
  const started = latch<void>();
  const stalled = latch<Response>();
  const controller = new AbortController();
  let sends = 0;
  const { transition } = fixture(async () => {
    sends++;
    started.resolve();
    return stalled.promise;
  });
  const pending = transition(controller.signal);
  const refusal = expect(pending).rejects.toMatchObject({
    code: "write_outcome_unknown",
  });
  await started.promise;
  controller.abort();
  await refusal;
  stalled.resolve(json({}));
  expect(sends).toBe(1);
});

it("keeps a write whose response body breaks unknown", async () => {
  const { transition } = fixture(
    async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(new Error("lost reply body"));
          },
        }),
        { headers: { "X-Todo-Contract-Major": "1" } },
      ),
  );
  await expect(transition()).rejects.toMatchObject({
    code: "write_outcome_unknown",
    exitCode: 1,
  });
});

it("refuses a generated request for a different Profile before sending", async () => {
  let calls = 0;
  const { scope } = fixture(async () => {
    calls++;
    return json(edited);
  });
  await expect(
    scope.request((api) => api.tasks.show({ params: { profile: home, task } })),
  ).rejects.toMatchObject({ code: "invalid_args" });
  expect(calls).toBe(0);
});

import { latch } from "./latch.ts";

it("refuses a path that would discard the captured Profile during URL normalization", async () => {
  let sent = 0;
  const client = createClient({
    baseUrl: origin,
    http: async () => {
      sent++;
      return json(edited);
    },
  });
  const scope = client.setScope({
    credential: "fixture",
    profile: ProfileId.make(".."),
  });
  await expect(
    scope.request((api, profile) =>
      api.tasks.show({ params: { profile, task } }),
    ),
  ).rejects.toMatchObject({ code: "invalid_args" });
  expect(sent).toBe(0);
});

it("gives each Span the same trace and request IDs that went to the host", async () => {
  const trace = {
    trace_id: DiagnosticTraceId.make("2c88d238-da38-4596-94b0-9dea24f68efc"),
    request_id: DiagnosticRequestId.make(
      "080fdd26-9bd1-4b60-88a8-a23f190cd070",
    ),
  };
  const phases: unknown[] = [];
  const client = createClient({
    baseUrl: origin,
    observe(sample, ids) {
      phases.push([
        sample.stage,
        sample.outcome,
        ids?.trace_id,
        ids?.request_id,
      ]);
    },
    http: async (request) => {
      expect(request.headers.get("X-Todo-Trace")).toBe(
        "2c88d238-da38-4596-94b0-9dea24f68efc",
      );
      expect(request.headers.get("X-Todo-Request")).toBe(
        "080fdd26-9bd1-4b60-88a8-a23f190cd070",
      );
      expect(request.redirect).toBe("error");
      expect(request.headers.has("cookie")).toBe(false);
      return json(health);
    },
  });
  await client
    .setScope({ credential: null, profile: null })
    .request((api) => api.system.health(), { trace });
  expect(phases).toEqual([
    [
      "response_handoff",
      "completed",
      "2c88d238-da38-4596-94b0-9dea24f68efc",
      "080fdd26-9bd1-4b60-88a8-a23f190cd070",
    ],
    [
      "body_completion",
      "completed",
      "2c88d238-da38-4596-94b0-9dea24f68efc",
      "080fdd26-9bd1-4b60-88a8-a23f190cd070",
    ],
    [
      "decode",
      "completed",
      "2c88d238-da38-4596-94b0-9dea24f68efc",
      "080fdd26-9bd1-4b60-88a8-a23f190cd070",
    ],
  ]);
});

it("does not publish a previously delivered result after an asynchronous consumer yields", async () => {
  const { client, scope, show } = fixture(async () => json(edited));
  const task = await show();
  client.signOut();
  let title: string | undefined;
  expect(
    scope.commit(() => {
      title = task.title;
    }),
  ).toBe(false);
  expect(title).toBeUndefined();
});

it("discards a decoded HTTP refusal if its Scope is replaced before delivery", async () => {
  const client = createClient({
    baseUrl: origin,
    http: async () =>
      json(
        {
          _tag: "Unauthorized",
          message: "invalid_credential",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        },
        401,
      ),
    observe(sample) {
      if (sample.stage === "decode")
        queueMicrotask(() => queueMicrotask(() => client.signOut()));
    },
  });
  const scope = client.setScope({ credential: "fixture", profile: work });
  await expect(
    scope.request((api, profile) =>
      api.tasks.show({ params: { profile, task } }),
    ),
  ).rejects.toMatchObject({ code: "stale_scope" });
});

it("decodes ActedOpLogEntry rows on reads.historyWithActors and classifies the route as history", async () => {
  const trace = {
    trace_id: DiagnosticTraceId.make("2c88d238-da38-4596-94b0-9dea24f68efc"),
    request_id: DiagnosticRequestId.make(
      "080fdd26-9bd1-4b60-88a8-a23f190cd070",
    ),
  };
  let body: unknown = actedHistory;
  const started: { method?: string; operation?: string }[] = [];
  const client = createClient({
    baseUrl: origin,
    http: async (request) => {
      expect(request.url).toBe(
        "http://fixture.invalid/profiles/work/tasks/task-1/history/with-actors",
      );
      return json(body);
    },
    observeRequest(event) {
      if (event.name === "request.started")
        started.push({ method: event.method, operation: event.operation });
    },
  });
  const scope = client.setScope({ credential: "fixture", profile: work });
  await expect(
    scope.request(
      (api, profile) =>
        api.reads.historyWithActors({ params: { profile, task } }),
      { trace },
    ),
  ).resolves.toEqual(actedHistory);
  expect(started).toEqual([{ method: "GET", operation: "history" }]);

  body = history;
  await expect(
    scope.request((api, profile) =>
      api.reads.historyWithActors({ params: { profile, task } }),
    ),
  ).rejects.toMatchObject({ code: "invalid_response" });
});

it("decodes quickAdd drafts and surfaces InvalidTask refusals", async () => {
  const seen: { method: string; path: string; body: unknown }[] = [];
  const draft = {
    title: "Pay rent",
    due_at: { kind: "date", date: "2026-12-01" },
    scheduled_at: null,
    priority: "P1",
    tags: ["bills"],
    project: "Home",
  };
  let status = 200;
  const { scope } = fixture(async (request) => {
    seen.push({
      method: request.method,
      path: new URL(request.url).pathname,
      body: await request.json(),
    });
    if (status === 422)
      return json(
        {
          _tag: "InvalidTask",
          message: "Add a title.",
          exit_code: 2,
          exit_meaning: "validation or usage",
        },
        422,
      );
    return json(draft);
  });
  const payload = Schema.decodeUnknownSync(QuickAddInput)({
    text: "Pay rent p1 #bills @Home due:2026-12-01",
    now: "2026-11-24T00:00:00Z",
    time_zone: "UTC",
  });
  const result = await scope.request((api, profile) =>
    api.reads.quickAdd({ params: { profile }, payload }),
  );
  expect(result).toEqual(draft);
  expect(seen[0]).toEqual({
    method: "POST",
    path: `/profiles/${work}/quick-add/parse`,
    body: {
      text: "Pay rent p1 #bills @Home due:2026-12-01",
      now: "2026-11-24T00:00:00Z",
      time_zone: "UTC",
    },
  });

  status = 422;
  await expect(
    scope.request((api, profile) =>
      api.reads.quickAdd({ params: { profile }, payload }),
    ),
  ).rejects.toMatchObject({
    status: 422,
    body: expect.objectContaining({ message: "Add a title." }),
  });
});

it("sends PATCH /recurrence payloads for attach and detach and surfaces TaskConflict refusals", async () => {
  const seen: { method: string; path: string; body: unknown }[] = [];
  let conflict = false;
  const { scope } = fixture(async (request) => {
    seen.push({
      method: request.method,
      path: new URL(request.url).pathname,
      body: await request.json(),
    });
    if (conflict)
      return json(
        {
          _tag: "Conflict",
          latest: edited,
          exit_code: 4,
          exit_meaning: "Conflict",
        },
        409,
      );
    return json({ ...edited, operation_position: { generation: "G", seq: 4 } });
  });
  const recurrence = {
    dtstart: { kind: "date" as const, date: "2026-12-01" as never },
    rrule: "FREQ=WEEKLY;BYDAY=TU" as never,
    exdate: [],
  };
  await scope.request((api, profile) =>
    api.tasks.setRecurrence({
      params: { profile, task },
      payload: {
        from_version: Version.make(1),
        changes: { title: "Repeat weekly" as never },
        recurrence,
      },
    }),
  );
  await scope.request((api, profile) =>
    api.tasks.setRecurrence({
      params: { profile, task },
      payload: {
        from_version: Version.make(2),
        changes: {},
        recurrence: null,
      },
    }),
  );
  expect(seen).toEqual([
    {
      method: "PATCH",
      path: `/profiles/${work}/tasks/${task}/recurrence`,
      body: {
        from_version: 1,
        changes: { title: "Repeat weekly" },
        recurrence: {
          dtstart: { kind: "date", date: "2026-12-01" },
          rrule: "FREQ=WEEKLY;BYDAY=TU",
          exdate: [],
        },
      },
    },
    {
      method: "PATCH",
      path: `/profiles/${work}/tasks/${task}/recurrence`,
      body: {
        from_version: 2,
        changes: {},
        recurrence: null,
      },
    },
  ]);

  conflict = true;
  await expect(
    scope.request((api, profile) =>
      api.tasks.setRecurrence({
        params: { profile, task },
        payload: {
          from_version: Version.make(2),
          changes: {},
          recurrence: null,
        },
      }),
    ),
  ).rejects.toBeInstanceOf(HttpRefusal);
});

it("handles concurrent requests on an active scope and decodes empty or malformed BufferedHttpClientResponse bodies", async () => {
  const seenAuth: string[] = [];
  const client = createClient({
    baseUrl: origin,
    http: async (request) => {
      seenAuth.push(request.headers.get("authorization") ?? "");
      if (request.url.endsWith("/health")) {
        await new Promise((r) => setTimeout(r, 10));
        return json(health);
      }
      return json({ ...edited, title: "Concurrent" });
    },
  });
  const scope = client.setScope({ credential: "first", profile: work });
  const healthPromise = scope.request((api) => api.system.health());
  const showPromise = scope.request((api, profile) =>
    api.tasks.show({ params: { profile, task } }),
  );

  const [healthRes, showRes] = await Promise.all([healthPromise, showPromise]);
  expect(healthRes).toEqual(health);
  expect(showRes.title).toBe("Concurrent");
  expect(seenAuth).toEqual(["Bearer first", "Bearer first"]);

  const nextScope = client.setScope({ credential: "second", profile: home });
  const nextShow = await nextScope.request((api, profile) =>
    api.tasks.show({ params: { profile, task } }),
  );
  expect(nextShow.title).toBe("Concurrent");
  expect(seenAuth).toEqual(["Bearer first", "Bearer first", "Bearer second"]);

  // Empty 200 body & invalid JSON trigger invalid_response synchronously inside BufferedHttpClientResponse.
  const emptyClient = createClient({
    baseUrl: origin,
    http: async () =>
      new Response("", {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Todo-Contract-Major": "1",
        },
      }),
  }).setScope({ credential: "first", profile: work });
  await expect(
    emptyClient.request((api) => api.system.health()),
  ).rejects.toMatchObject({ code: "invalid_response" });

  const brokenJsonClient = createClient({
    baseUrl: origin,
    http: async () =>
      new Response("{not-json", {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Todo-Contract-Major": "1",
        },
      }),
  }).setScope({ credential: "first", profile: work });
  await expect(
    brokenJsonClient.request((api) => api.system.health()),
  ).rejects.toMatchObject({ code: "invalid_response" });
});

it("decodes attached response bytes without reading the Response stream and still emits body_completion", async () => {
  const trace = {
    trace_id: DiagnosticTraceId.make("2c88d238-da38-4596-94b0-9dea24f68efc"),
    request_id: DiagnosticRequestId.make(
      "080fdd26-9bd1-4b60-88a8-a23f190cd070",
    ),
  };
  let touchedStream = false;
  const stages: string[] = [];
  const client = createClient({
    baseUrl: origin,
    observe(sample) {
      stages.push(`${sample.stage}:${sample.outcome}`);
    },
    http: async () => {
      const stream = new ReadableStream(
        {
          pull() {
            touchedStream = true;
          },
        },
        { highWaterMark: 0 },
      );
      const response = new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Todo-Contract-Major": "1",
        },
      });
      attachResponseBytes(
        response,
        new TextEncoder().encode(JSON.stringify(edited)),
      );
      return response;
    },
  });
  const scope = client.setScope({ credential: "fixture", profile: work });
  await expect(
    scope.request(
      (api, profile) => api.tasks.show({ params: { profile, task } }),
      { trace },
    ),
  ).resolves.toEqual(edited);
  expect(touchedStream).toBe(false);
  expect(stages).toEqual([
    "response_handoff:completed",
    "body_completion:completed",
    "decode:completed",
  ]);
});
