import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { CONTRACT_MAJOR_HEADER, type CredentialInfo } from "@todo/contract";
import { vi } from "vitest";

vi.mock("@todo/contract/openapi.json", () => ({
  default: readFileSync(
    new URL("../../../packages/contract/openapi.json", import.meta.url),
    "utf8",
  ),
}));

import { type SpanSample, traceHeaders } from "@todo/profiler";
import { type Authority, FeedWake, type Store } from "@todo/store";
import { Effect, Schema } from "effect";
import { replayCoverage } from "../src/feed/coverage.ts";
import { createCursorCodec } from "../src/feed/cursor.ts";
import { viewClock } from "../src/feed/view-clock.ts";
import { webHandler } from "../src/http/router.ts";
import {
  httpSpans,
  noteTaskOperation,
  traceRequest,
} from "../src/http/tracing.ts";

const uuidV4Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sessionCred = "ses_valid_owner_session";
const tokenCred = "tok_readonly_token";
const clientTraceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const clientRequestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const sessionInfo: CredentialInfo = {
  id: "cred-session",
  kind: "session",
  name: null,
  profile: null,
  scope: "read-write",
  created_at: Schema.decodeUnknownSync(Schema.String)(
    "2026-11-24T00:00:00.000Z",
  ) as CredentialInfo["created_at"],
  expires_at: Schema.decodeUnknownSync(Schema.String)(
    "2026-11-25T00:00:00.000Z",
  ) as CredentialInfo["expires_at"],
  revoked_at: null,
};

type RecordedItem = {
  readonly sample: SpanSample;
  readonly joins: ReturnType<typeof import("@todo/profiler")["readTraceJoins"]>;
  readonly role: "server" | "scheduler" | undefined;
};

async function createMeasurementHarness() {
  const recorded: RecordedItem[] = [];
  const spans = httpSpans((sample, joins, role) => {
    recorded.push({ sample, joins: joins ?? {}, role });
  });

  const authority: Pick<
    Authority,
    "whoami" | "listProfiles" | "listTasks" | "append"
  > = {
    whoami(credential) {
      if (credential === sessionCred) {
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.25,
          outcome: "completed",
        });
        return { kind: "credential", credential: sessionInfo } as const;
      }
      if (credential === tokenCred) {
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.25,
          outcome: "completed",
        });
        return {
          kind: "credential",
          credential: {
            ...sessionInfo,
            kind: "token",
            name: "ci",
            scope: "read-only",
          },
        } as const;
      }
      spans.observe({
        stage: "authentication",
        start_ms: 0,
        duration_ms: 0.25,
        outcome: "refused",
      });
      return { kind: "auth_refused", detail: "invalid_credential" } as const;
    },
    listProfiles(credential) {
      if (credential !== sessionCred) {
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.2,
          outcome: "refused",
        });
        return { kind: "auth_refused", detail: "invalid_credential" } as const;
      }
      spans.observe({
        stage: "authentication",
        start_ms: 0,
        duration_ms: 0.2,
        outcome: "completed",
      });
      return { kind: "listed", profiles: [] } as const;
    },
    listTasks() {
      spans.observe({
        stage: "authentication",
        start_ms: 0,
        duration_ms: 0.2,
        outcome: "completed",
      });
      return {
        kind: "read",
        value: { ok: true as const, tasks: [] },
        profile: { kind: "present" as const },
      } as never;
    },
    append() {
      return Promise.resolve({ kind: "Failed" } as never);
    },
  };

  const feeds = {
    signal: new AbortController().signal,
    wake: new FeedWake(),
    patch: {
      codec: createCursorCodec(createSecretKey(Buffer.alloc(32, 7))),
      coverage: replayCoverage(spans.observe),
      clock: viewClock,
      observe: spans.observe,
    },
  };

  const handle = await Effect.runPromise(
    Effect.scoped(
      webHandler({
        authority: authority as Authority,
        store: {
          readCut: () => ({
            value: undefined,
            marker: { generation: 1, seq: 1 },
          }),
        } as unknown as Store,
        spans,
        build: "test-build",
        feeds,
        allowedHosts: new Set(["127.0.0.1"]),
      }),
    ),
  );

  return { handle, recorded, spans };
}

describe("M6-8d server measurement completeness", () => {
  it("emits entry Spans with bounded first_use and status outcomes across 200 and pre-handler 400/401/403/404", async () => {
    const { handle, recorded } = await createMeasurementHarness();

    // First /health hit: first_use = true
    const health1 = await handle(
      new Request("http://127.0.0.1:4311/health", {
        headers: { host: "127.0.0.1:4311" },
      }),
    );
    expect(health1.status).toBe(200);
    // Second /health hit: first_use = false
    const health2 = await handle(
      new Request("http://127.0.0.1:4311/health", {
        headers: { host: "127.0.0.1:4311" },
      }),
    );
    expect(health2.status).toBe(200);

    // Pre-handler 403 forbidden host
    const forbiddenHost = await handle(
      new Request("http://127.0.0.1:4311/health", {
        headers: { host: "evil.example" },
      }),
    );
    expect(forbiddenHost.status).toBe(403);

    // Unknown path -> 404 unmatched
    const notFound = await handle(
      new Request("http://127.0.0.1:4311/does-not-exist", {
        headers: { host: "127.0.0.1:4311" },
      }),
    );
    expect(notFound.status).toBe(404);

    // Unauthorized -> 401
    const unauth = await handle(
      new Request("http://127.0.0.1:4311/auth/session", {
        headers: { host: "127.0.0.1:4311" },
      }),
    );
    expect(unauth.status).toBe(401);

    // Bad query -> 400
    const badQuery = await handle(
      new Request("http://127.0.0.1:4311/auth/session?extra=1", {
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
        },
      }),
    );
    expect(badQuery.status).toBe(400);

    const entries = recorded.filter((item) => item.sample.stage === "entry");
    expect(entries).toHaveLength(6);
    expect(entries[0]?.sample).toMatchObject({
      stage: "entry",
      outcome: "completed",
      metadata: { operation: "health", first_use: true },
    });
    expect(entries[1]?.sample).toMatchObject({
      stage: "entry",
      outcome: "completed",
      metadata: { operation: "health", first_use: false },
    });
    expect(entries[2]?.sample).toMatchObject({
      stage: "entry",
      outcome: "refused",
      metadata: { operation: "health", first_use: false },
    });
    expect(entries[3]?.sample).toMatchObject({
      stage: "entry",
      outcome: "refused",
      metadata: { operation: "unmatched", first_use: true },
    });
    expect(entries[4]?.sample).toMatchObject({
      stage: "entry",
      outcome: "refused",
      metadata: { operation: "auth", first_use: true },
    });
    expect(entries[5]?.sample).toMatchObject({
      stage: "entry",
      outcome: "refused",
      metadata: { operation: "auth", first_use: false },
    });

    const handlers = recorded.filter((item) => item.sample.stage === "handler");
    expect(handlers.some((h) => h.sample.outcome === "refused")).toBe(true);
  });

  it("preserves valid client request/trace ids or generates fresh UUID v4s, echoing X-Todo-Request on every response (even 401/403 where Server-Timing stays suppressed)", async () => {
    const { handle, recorded } = await createMeasurementHarness();

    // 1. Client sends valid UUID v4 trace and request ids.
    const valid = await handle(
      new Request("http://127.0.0.1:4311/auth/session", {
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
          [traceHeaders.trace]: clientTraceId,
          [traceHeaders.request]: clientRequestId,
        },
      }),
    );
    expect(valid.status).toBe(200);
    expect(valid.headers.get("x-todo-request")).toBe(clientRequestId);
    expect(valid.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
    expect(valid.headers.get("server-timing")).toContain("todo-auth;dur=");
    expect(recorded.length).toBeGreaterThanOrEqual(4);
    for (const item of recorded) {
      expect(item.joins.trace_id).toBe(clientTraceId);
      expect(item.joins.request_id).toBe(clientRequestId);
      expect(item.role).toBe("server");
    }

    // 2. Client omits headers -> server generates valid UUID v4 shared across every Span and echoed on 401 without Server-Timing.
    recorded.length = 0;
    const unauth = await handle(
      new Request("http://127.0.0.1:4311/profiles", {
        headers: {
          host: "127.0.0.1:4311",
          authorization: "Bearer ses_wrong",
        },
      }),
    );
    expect(unauth.status).toBe(401);
    const echoedUnauth = unauth.headers.get("x-todo-request");
    expect(echoedUnauth).toMatch(uuidV4Pattern);
    expect(unauth.headers.get("server-timing")).toBeNull();
    expect(recorded.length).toBeGreaterThanOrEqual(2);
    const mintedTraces = new Set(recorded.map((item) => item.joins.trace_id));
    const mintedRequests = new Set(
      recorded.map((item) => item.joins.request_id),
    );
    expect(mintedTraces.size).toBe(1);
    expect([...mintedTraces][0]).toMatch(uuidV4Pattern);
    expect(mintedRequests).toEqual(new Set([echoedUnauth]));

    // 3. Malformed client X-Todo-Request / X-Todo-Trace replaced on 403 while Server-Timing stays suppressed.
    recorded.length = 0;
    const malformed = await handle(
      new Request("http://127.0.0.1:4311/health", {
        headers: {
          host: "remote.example",
          authorization: `Bearer ${sessionCred}`,
          [traceHeaders.trace]: "not-a-uuid",
          [traceHeaders.request]: "also-bad",
        },
      }),
    );
    expect(malformed.status).toBe(403);
    const echoedForbidden = malformed.headers.get("x-todo-request");
    expect(echoedForbidden).toMatch(uuidV4Pattern);
    expect(echoedForbidden).not.toBe("also-bad");
    expect(malformed.headers.get("server-timing")).toBeNull();
    expect(recorded.some((item) => item.sample.stage === "entry")).toBe(true);
    for (const item of recorded) {
      expect(item.joins.request_id).toBe(echoedForbidden);
      expect(item.joins.trace_id).toMatch(uuidV4Pattern);
    }
  });

  it("attributes universal route operations across health/auth/profiles/tasks.list/tasks.write/openapi without clobbering explicit metadata.operation", async () => {
    const { handle, recorded, spans } = await createMeasurementHarness();

    await handle(
      new Request("http://127.0.0.1:4311/profiles", {
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
        },
      }),
    );
    await handle(
      new Request("http://127.0.0.1:4311/profiles/work/tasks", {
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
        },
      }),
    );
    await handle(
      new Request("http://127.0.0.1:4311/openapi.json", {
        headers: { host: "127.0.0.1:4311" },
      }),
    );

    const handlerOps = recorded
      .filter((item) => item.sample.stage === "handler")
      .map(
        (item) =>
          (item.sample.metadata as { operation?: string } | undefined)
            ?.operation,
      );
    expect(handlerOps).toEqual(["profiles", "tasks.list", "other"]);

    // Explicit raw.metadata.operation is preserved when noteTaskOperation sets a route operation.
    await traceRequest(
      new Request("http://127.0.0.1:4311/profiles/work/tasks", {
        method: "POST",
      }),
      async () => {
        noteTaskOperation("tasks.write");
        spans.observe({
          stage: "domain",
          start_ms: 1,
          duration_ms: 1,
          outcome: "completed",
          metadata: { operation: "reads.quickAdd" },
        });
        spans.observe({
          stage: "handler",
          start_ms: 0,
          duration_ms: 2,
          outcome: "completed",
        });
        return new Response(null, { status: 200 });
      },
    );

    const lastTwo = recorded.slice(-2);
    expect(lastTwo[0]?.sample.metadata).toMatchObject({
      operation: "reads.quickAdd",
    });
    expect(lastTwo[1]?.sample.metadata).toMatchObject({
      operation: "tasks.write",
    });
  });

  it("emits writer_lock_wait unconditionally with lock_holder='external_or_unknown' from write wal.begin and feeds Server-Timing todo-queue", async () => {
    const recorded: SpanSample[] = [];
    const spans = httpSpans((sample) => {
      recorded.push(sample);
    });

    const { HttpEffect, HttpServerResponse } = await import("effect/http");
    const web = HttpEffect.toWebHandler(
      Effect.sync(() => {
        // Read wal.begin or write wal.queue must NOT emit writer_lock_wait.
        spans.observeStorage({
          operation: "read",
          engine: {
            version: "3.54.1",
            sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
          },
          stage: "wal.begin",
          start_ms: 1,
          duration_ms: 0.5,
          outcome: "completed",
          metadata: { busy_count: 0 },
        });
        spans.observeStorage({
          operation: "write",
          engine: {
            version: "3.54.1",
            sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
          },
          stage: "wal.queue",
          start_ms: 2,
          duration_ms: 0.3,
          outcome: "completed",
          metadata: { busy_count: 0 },
        });
        // Write wal.begin MUST emit raw wal.begin AND one writer_lock_wait even when busy_count === 0!
        spans.observeStorage({
          operation: "write",
          engine: {
            version: "3.54.1",
            sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
          },
          stage: "wal.begin",
          start_ms: 3,
          duration_ms: 1.75,
          outcome: "completed",
          metadata: { busy_count: 0 },
        });
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.25,
          outcome: "completed",
        });
        return HttpServerResponse.empty({ status: 200 });
      }).pipe(spans.handler),
      (effect) => spans.withTiming(effect),
    );

    const response = await traceRequest(
      new Request("http://127.0.0.1:4311/profiles/work/tasks", {
        method: "POST",
        headers: { authorization: `Bearer ${sessionCred}` },
      }),
      async () => {
        const { noteBearer } = await import("../src/http/tracing.ts");
        noteBearer(sessionCred);
        return web(
          new Request("http://127.0.0.1:4311/profiles/work/tasks", {
            method: "POST",
          }),
        );
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("server-timing")).toContain(
      "todo-queue;dur=1.75",
    );
    const waits = recorded.filter((s) => s.stage === "writer_lock_wait");
    expect(waits).toHaveLength(1);
    expect(waits[0]).toMatchObject({
      stage: "writer_lock_wait",
      duration_ms: 1.75,
      outcome: "completed",
      metadata: { lock_holder: "external_or_unknown" },
    });
    expect(recorded.filter((s) => s.stage === "wal.begin")).toHaveLength(2);
    expect(recorded.filter((s) => s.stage === "wal.queue")).toHaveLength(1);
  });
});
