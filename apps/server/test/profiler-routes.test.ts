import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { CONTRACT_MAJOR_HEADER } from "@todo/contract";
import { vi } from "vitest";

vi.mock("@todo/contract/openapi.json", () => ({
  default: readFileSync(
    new URL("../../../packages/contract/openapi.json", import.meta.url),
    "utf8",
  ),
}));

import {
  DiagnosticEvent,
  DiagnosticRunId,
  recordingBadRequestRefusals,
  recordingConflictRefusals,
  recordingLimits,
  recordingNotFoundRefusals,
  recordingRefusalRecovery,
  recordingUnavailableRefusals,
} from "@todo/profiler";
import type {
  CompareReply,
  ReadReply,
  Receipt,
  ShowPage,
  ShowReply,
} from "@todo/profiler/recorder";
import { type Authority, FeedWake, type Store } from "@todo/store";
import { Effect, Layer, Schema } from "effect";
import { HttpEffect, HttpRouter } from "effect/http";
import { replayCoverage } from "../src/feed/coverage.ts";
import { createCursorCodec } from "../src/feed/cursor.ts";
import { viewClock } from "../src/feed/view-clock.ts";
import type {
  OwnerProfilerRecorder,
  ProfilerRecorderSource,
} from "../src/http/profiler.ts";
import { todoRoutes, webHandler } from "../src/http/router.ts";
import { httpSpans, traceRequest } from "../src/http/tracing.ts";

const runId = "11111111-1111-4111-8111-111111111111";
const secondRunId = "99999999-9999-4999-8999-999999999999";
const batchId = "22222222-2222-4222-8222-222222222222";
const brandedRunId = Schema.decodeUnknownSync(DiagnosticRunId)(runId);
const brandedSecondRunId =
  Schema.decodeUnknownSync(DiagnosticRunId)(secondRunId);
const brandedBatchId = Schema.decodeUnknownSync(DiagnosticRunId)(batchId);
const buildId = "deadbeef";
const sourceHash = "a".repeat(64);
const sessionCred = "ses_valid_owner_session";
const tokenCred = "tok_automation_token";

const zeroLoss = {
  dropped_batches: 0,
  dropped_events: 0,
  expired_events: 0,
  capacity_events: 0,
  storage_failures: 0,
  duplicate_batches: 0,
  admission_bytes: 0,
};

const statusFixture = {
  bytes: 512,
  queued_bytes: 64,
  batches: 1,
  loss: { ...zeroLoss },
  admission_bytes: 0,
};

const completeAdmission = {
  schema_version: 1 as const,
  policy: "whole_batch" as const,
  refused_batches: 0,
  unadmitted_events: 0,
  incomplete: false,
};

const incompleteAdmission = {
  schema_version: 1 as const,
  policy: "whole_batch" as const,
  refused_batches: 1,
  unadmitted_events: 2,
  incomplete: true,
};

const recordedRun = {
  run_id: brandedRunId,
  app: "cli" as const,
  build_id: buildId,
  contract_id: "unknown",
  engine: {
    version: "1.0.0",
    sourceId: `2026-11-21 09:19:48 ${sourceHash}`,
  },
  admission: completeAdmission,
};

const sampleEvent = Schema.decodeUnknownSync(DiagnosticEvent)({
  schema_version: 1,
  run_id: runId,
  process_role: "cli",
  build_id: buildId,
  contract_id: "unknown",
  mode: "headless",
  input_kind: "command",
  workload: "warm",
  category: {
    inventory_id: "I07",
    subtype: "task.selection.pointer",
  },
  sequence: 1,
  monotonic_ms: 10,
  clock_unit: "ms",
  trace_id: "33333333-3333-4333-8333-333333333333",
  span_id: "44444444-4444-4444-8444-444444444444",
  action_id: "55555555-5555-4555-8555-555555555555",
  request_id: "66666666-6666-4666-8666-666666666666",
  name: "request.started",
  method: "GET",
  operation: "tasks.list",
});

const showPageFixture: ShowPage = {
  kind: "show",
  run: recordedRun,
  summary: [
    {
      process_role: "cli",
      category: { inventory_id: "I07", subtype: "task.selection.pointer" },
      mode: "headless",
      input_kind: "command",
      workload: "warm",
      starts: 1,
      completed_samples: 1,
      by_outcome: {
        completed: 1,
        pending: 0,
        superseded: 0,
        refused: 0,
        conflicted: 0,
        failed: 0,
        cancelled: 0,
        unavailable: 0,
        crashed: 0,
        timed_out: 0,
        lost: 0,
      },
      p50_ms: 10,
      p90_ms: 10,
      p99_ms: 10,
      max_ms: 10,
      by_20_ms: 1,
      by_300_ms: 1,
      fraction_by_20_ms: 1,
      fraction_by_300_ms: 1,
      oldest_incomplete_ms: null,
      evidence: "sparse",
    },
  ],
  omitted_groups: 0,
  clock_discontinuities: 0,
  sequence_gaps: 0,
  recovery_uncertain: false,
  unattributed_lost_starts: 0,
  status: statusFixture,
};

const incomingBatch = {
  schema_version: 1,
  batch_id: batchId,
  run: {
    run_id: runId,
    app: "cli",
    build_id: buildId,
    contract_id: "unknown",
  },
  events: [sampleEvent],
};

function harness(options?: {
  recorderReplies?: {
    ingest?: (opts: {
      credential: string;
      text: string;
      dryRun?: boolean;
    }) => Promise<Receipt>;
    runs?: (
      offset?: unknown,
    ) => Promise<Awaited<ReturnType<OwnerProfilerRecorder["runs"]>>>;
    show?: (run: unknown) => Promise<ShowReply>;
    read?: (run: unknown, after?: unknown) => Promise<ReadReply>;
    compare?: (before: unknown, after: unknown) => Promise<CompareReply>;
  };
  noRecorder?: boolean;
}) {
  let ownerActive = true;
  const authChecks: string[] = [];
  const auditRefusals: string[] = [];
  const recordedSpans: Array<{
    stage: string;
    operation?: string;
    outcome: string;
  }> = [];
  const spans = httpSpans((sample) => {
    const operation =
      sample.metadata &&
      "operation" in sample.metadata &&
      typeof sample.metadata.operation === "string"
        ? sample.metadata.operation
        : undefined;
    recordedSpans.push({
      stage: sample.stage,
      ...(operation !== undefined ? { operation } : {}),
      outcome: sample.outcome,
    });
  });

  const authority: Pick<Authority, "diagnosticsRead" | "ownerPermit"> = {
    diagnosticsRead(credential, read) {
      authChecks.push(credential);
      if (credential === sessionCred && ownerActive) {
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.25,
          outcome: "completed",
        });
        const now = Date.now();
        return { kind: "read", value: read(0 as never, now), time: now };
      }
      if (credential === tokenCred) {
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.25,
          outcome: "refused",
        });
        auditRefusals.push(`token:${credential}`);
        return { kind: "auth_refused", detail: "owner_required" };
      }
      spans.observe({
        stage: "authentication",
        start_ms: 0,
        duration_ms: 0.25,
        outcome: "refused",
      });
      auditRefusals.push(`invalid:${credential}`);
      return { kind: "auth_refused", detail: "invalid_credential" };
    },
    ownerPermit(credential) {
      return credential === sessionCred && ownerActive
        ? "current-owner-session"
        : "denied";
    },
  };

  const recorderCalls: unknown[][] = [];
  const profilerRecorder: ProfilerRecorderSource | undefined =
    options?.noRecorder
      ? undefined
      : {
          owner(): OwnerProfilerRecorder {
            return {
              async ingest(credential, body, ingestOptions) {
                const text = await body();
                recorderCalls.push([
                  "ingest",
                  credential,
                  text,
                  Boolean(ingestOptions?.dryRun),
                ]);
                if (options?.recorderReplies?.ingest) {
                  return options.recorderReplies.ingest({
                    credential: String(credential),
                    text,
                    ...(ingestOptions?.dryRun !== undefined
                      ? { dryRun: ingestOptions.dryRun }
                      : {}),
                  });
                }
                return {
                  kind: ingestOptions?.dryRun ? "validated" : "stored",
                  duplicate: false,
                  events: 1,
                  admission: completeAdmission,
                  status: statusFixture,
                };
              },
              async runs(credential, offset) {
                recorderCalls.push(["runs", credential, offset]);
                if (options?.recorderReplies?.runs)
                  return options.recorderReplies.runs(offset);
                return {
                  kind: "runs",
                  runs: [recordedRun],
                  items: [
                    { run: recordedRun, events: 1, bytes: 200, batches: 1 },
                  ],
                  next: null,
                  loss: zeroLoss,
                  status: statusFixture,
                };
              },
              async show(credential, requestedRunId) {
                recorderCalls.push(["show", credential, requestedRunId]);
                if (options?.recorderReplies?.show)
                  return options.recorderReplies.show(requestedRunId);
                return showPageFixture;
              },
              async read(credential, requestedRunId, after) {
                recorderCalls.push(["read", credential, requestedRunId, after]);
                if (options?.recorderReplies?.read)
                  return options.recorderReplies.read(requestedRunId, after);
                return {
                  kind: "page",
                  run: recordedRun,
                  batch_id: brandedBatchId,
                  events: [sampleEvent],
                  next: 1,
                  status: statusFixture,
                };
              },
              async compare(credential, before, after) {
                recorderCalls.push(["compare", credential, before, after]);
                if (options?.recorderReplies?.compare)
                  return options.recorderReplies.compare(before, after);
                return {
                  kind: "compare",
                  before: showPageFixture,
                  after: {
                    ...showPageFixture,
                    run: {
                      ...recordedRun,
                      run_id: brandedSecondRunId,
                    },
                  },
                  comparable: true,
                };
              },
            };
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

  return {
    authChecks,
    auditRefusals,
    recorderCalls,
    recordedSpans,
    revokeSession() {
      ownerActive = false;
    },
    async buildWebHandler(allowedHosts = new Set<string>()) {
      const runtime = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* webHandler({
              authority: authority as Authority,
              store: {} as Store,
              spans,
              build: buildId,
              feeds,
              allowedHosts,
              profilerRecorder,
            });
            return handle;
          }),
        ),
      );
      return (request: Request) =>
        traceRequest(request, () => runtime(request));
    },
    async buildDirectRouterHandler(allowedHosts = new Set<string>()) {
      const context = await Effect.runPromise(
        Effect.scoped(
          Layer.build(
            todoRoutes({
              authority: authority as Authority,
              store: {} as Store,
              spans,
              build: buildId,
              feeds,
              profilerRecorder,
              allowedHosts,
            }).pipe(Layer.provideMerge(HttpRouter.layer)),
          ),
        ),
      );
      const router = await Effect.runPromise(
        HttpRouter.HttpRouter.pipe(Effect.provideContext(context)),
      );
      const web = HttpEffect.toWebHandler(router.asHttpEffect());
      return (request: Request) => traceRequest(request, () => web(request));
    },
  };
}

function loopbackRequest(
  path: string,
  init: {
    method?: string;
    credential?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
) {
  return new Request(`http://127.0.0.1${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: {
      host: "127.0.0.1:4311",
      ...(init.credential
        ? { authorization: `Bearer ${init.credential}` }
        : {}),
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
    ...(init.body !== undefined ? { body: init.body } : {}),
  });
}

describe("profiler HTTP routes", () => {
  it("handles all five routes on Owner Session with no-store, contract major, Server-Timing, and operation tracing", async () => {
    const env = harness();
    const call = await env.buildWebHandler();
    const formattedBody = JSON.stringify(incomingBatch, null, 2);

    const ingest = await call(
      loopbackRequest("/diagnostics/profiler/ingest", {
        method: "POST",
        credential: sessionCred,
        body: formattedBody,
      }),
    );
    expect(ingest.status).toBe(200);
    expect(ingest.headers.get("cache-control")).toBe("no-store");
    expect(ingest.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
    expect(ingest.headers.get("server-timing")).toContain("todo-handler;dur=");
    expect(ingest.headers.get("server-timing")).toContain("todo-auth;dur=");
    expect(await ingest.json()).toMatchObject({
      accepted: true,
      durability: "stored",
      duplicate: false,
      dry_run: false,
      events: 1,
    });
    expect(env.recorderCalls[0]).toEqual([
      "ingest",
      sessionCred,
      formattedBody,
      false,
    ]);

    const dryRun = await call(
      loopbackRequest("/diagnostics/profiler/ingest?dry_run=true", {
        method: "POST",
        credential: sessionCred,
        body: formattedBody,
      }),
    );
    expect(dryRun.status).toBe(200);
    expect(dryRun.headers.get("cache-control")).toBe("no-store");
    expect(await dryRun.json()).toMatchObject({
      accepted: true,
      durability: "validated",
      dry_run: true,
    });
    expect(env.recorderCalls[1]).toEqual([
      "ingest",
      sessionCred,
      formattedBody,
      true,
    ]);

    const runs = await call(
      loopbackRequest("/diagnostics/profiler/runs?cursor=5", {
        credential: sessionCred,
      }),
    );
    expect(runs.status).toBe(200);
    expect(runs.headers.get("cache-control")).toBe("no-store");
    expect(runs.headers.get("server-timing")).toContain("todo-handler;dur=");
    expect(runs.headers.get("server-timing")).toContain("todo-auth;dur=");
    expect(await runs.json()).toMatchObject({
      runs: [{ run: { run_id: runId }, events: 1, bytes: 200, batches: 1 }],
      next_cursor: null,
    });
    expect(env.recorderCalls[2]).toEqual(["runs", sessionCred, 5]);

    const show = await call(
      loopbackRequest(`/diagnostics/profiler/runs/${runId}`, {
        credential: sessionCred,
      }),
    );
    expect(show.status).toBe(200);
    expect(show.headers.get("cache-control")).toBe("no-store");
    expect(await show.json()).toMatchObject({
      run: { run_id: runId },
      omitted_groups: 0,
      recovery_uncertain: false,
    });

    const exported = await call(
      loopbackRequest(`/diagnostics/profiler/runs/${runId}/export`, {
        credential: sessionCred,
      }),
    );
    expect(exported.status).toBe(200);
    expect(exported.headers.get("cache-control")).toBe("no-store");
    expect(await exported.json()).toMatchObject({
      batches: [{ batch_id: batchId, events: [{ sequence: 1 }] }],
      next_cursor: 1,
    });

    const compared = await call(
      loopbackRequest(
        `/diagnostics/profiler/compare?before=${runId}&after=${secondRunId}`,
        { credential: sessionCred },
      ),
    );
    expect(compared.status).toBe(200);
    expect(compared.headers.get("cache-control")).toBe("no-store");
    expect(await compared.json()).toMatchObject({
      comparable: true,
      before: { run: { run_id: runId } },
      after: { run: { run_id: secondRunId } },
    });

    const operations = new Set(
      env.recordedSpans.map((span) => span.operation).filter(Boolean),
    );
    for (const op of [
      "profiler.ingest",
      "profiler.runs",
      "profiler.show",
      "profiler.export",
      "profiler.compare",
    ]) {
      expect(operations.has(op)).toBe(true);
    }
  });

  it("enforces Owner Session auth with audit and re-audits mid-flight denied sessions", async () => {
    const env = harness();
    const call = await env.buildWebHandler();

    const tokenReply = await call(
      loopbackRequest("/diagnostics/profiler/runs", { credential: tokenCred }),
    );
    expect(tokenReply.status).toBe(403);
    expect(tokenReply.headers.get("server-timing")).toBeNull();
    expect(env.auditRefusals).toEqual([`token:${tokenCred}`]);

    const bogusReply = await call(
      loopbackRequest("/diagnostics/profiler/runs", {
        credential: "ses_invalid",
      }),
    );
    expect(bogusReply.status).toBe(401);
    expect(bogusReply.headers.get("server-timing")).toBeNull();
    expect(env.auditRefusals).toEqual([
      `token:${tokenCred}`,
      "invalid:ses_invalid",
    ]);

    const midFlight = harness({
      recorderReplies: {
        runs: async () => {
          midFlight.revokeSession();
          return { kind: "denied" };
        },
      },
    });
    const midCall = await midFlight.buildWebHandler();
    const revokedReply = await midCall(
      loopbackRequest("/diagnostics/profiler/runs", {
        credential: sessionCred,
      }),
    );
    expect(revokedReply.status).toBe(401);
    expect(revokedReply.headers.get("server-timing")).toBeNull();
    expect(midFlight.authChecks).toEqual([sessionCred, sessionCred]);
    expect(midFlight.auditRefusals).toEqual([`invalid:${sessionCred}`]);
  });

  it("enforces direct loopback, anti-proxy, defense-in-depth router guard, and 128 KiB ingest cap", async () => {
    const env = harness();
    const call = await env.buildWebHandler();
    const direct = await env.buildDirectRouterHandler();

    const remoteHost = await call(
      loopbackRequest("/diagnostics/profiler/runs", {
        credential: sessionCred,
        headers: { host: "alias.example" },
      }),
    );
    expect(remoteHost.status).toBe(403);
    expect(await remoteHost.json()).toMatchObject({ code: "forbidden_host" });

    for (const proxyHeader of [
      "forwarded",
      "x-forwarded-for",
      "x-forwarded-host",
      "x-forwarded-proto",
    ]) {
      const proxied = await call(
        loopbackRequest("/diagnostics/profiler/runs", {
          credential: sessionCred,
          headers: { [proxyHeader]: "127.0.0.1" },
        }),
      );
      expect(proxied.status).toBe(403);
      expect(await proxied.json()).toMatchObject({ code: "forbidden_proxy" });
    }

    const directBlocked = await direct(
      loopbackRequest("/diagnostics/profiler/runs", {
        credential: sessionCred,
        headers: { host: "alias.example" },
      }),
    );
    expect(directBlocked.status).toBe(403);
    expect(await directBlocked.json()).toMatchObject({
      _tag: "Forbidden",
      message: "direct_loopback_required",
    });

    const oversized = await call(
      loopbackRequest("/diagnostics/profiler/ingest", {
        method: "POST",
        credential: sessionCred,
        body: "x".repeat(recordingLimits.batchBytes + 1),
      }),
    );
    expect(oversized.status).toBe(413);
  });

  it("refuses a valid Owner on loopback while other hosts are allowed, at both guards", async () => {
    const env = harness();
    const request = (host: string) =>
      loopbackRequest("/diagnostics/profiler/runs", {
        credential: sessionCred,
        headers: { host },
      });
    const allowed = new Set(["192.168.1.20"]);
    for (const call of [
      await env.buildWebHandler(allowed),
      await env.buildDirectRouterHandler(allowed),
    ])
      for (const host of ["localhost", "127.0.0.1:4311", "192.168.1.20:4311"]) {
        const reply = await call(request(host));
        expect(reply.status, host).toBe(403);
        expect(await reply.json()).toMatchObject({
          _tag: "Forbidden",
          message: expect.stringContaining(
            "The profiler is off while TODO_ALLOWED_HOSTS is set",
          ),
        });
      }
    expect(env.authChecks).toEqual([]);
    expect(env.recorderCalls).toEqual([]);

    const local = await env.buildWebHandler();
    expect((await local(request("localhost"))).status).toBe(200);
  });

  it("maps all typed refusals to 400 / 404 / 409 / 503 with typed reasons", async () => {
    const conflictEnv = harness({
      recorderReplies: {
        ingest: async () => ({
          kind: "action_conflict",
          recovery: recordingRefusalRecovery,
        }),
        show: async () => ({ kind: "recording_changed" }),
        read: async () => ({ kind: "expired_cursor" }),
        compare: async () => ({
          kind: "incomparable",
          reason: "app_mismatch",
        }),
        runs: async () => ({ kind: "queue_full" }),
      },
    });
    const call = await conflictEnv.buildWebHandler();

    const ingestConflict = await call(
      loopbackRequest("/diagnostics/profiler/ingest", {
        method: "POST",
        credential: sessionCred,
        body: JSON.stringify(incomingBatch),
      }),
    );
    const showConflict = await call(
      loopbackRequest(`/diagnostics/profiler/runs/${runId}`, {
        credential: sessionCred,
      }),
    );
    const expiredCursor = await call(
      loopbackRequest(`/diagnostics/profiler/runs/${runId}/export?cursor=9`, {
        credential: sessionCred,
      }),
    );
    const incomparable = await call(
      loopbackRequest(
        `/diagnostics/profiler/compare?before=${runId}&after=${secondRunId}`,
        { credential: sessionCred },
      ),
    );
    const runsUnavailable = await call(
      loopbackRequest("/diagnostics/profiler/runs", {
        credential: sessionCred,
      }),
    );
    expect(ingestConflict.status).toBe(409);
    expect(await ingestConflict.json()).toMatchObject({
      _tag: "RecordingConflict",
      reason: "action_conflict",
      message: recordingConflictRefusals.action_conflict,
      recovery: recordingRefusalRecovery,
      exit_code: 4,
    });

    expect(showConflict.status).toBe(409);
    expect(await showConflict.json()).toMatchObject({
      _tag: "RecordingConflict",
      reason: "recording_changed",
      message: recordingConflictRefusals.recording_changed,
      exit_code: 4,
    });

    expect(expiredCursor.status).toBe(400);
    expect(await expiredCursor.json()).toMatchObject({
      _tag: "RecordingBadRequest",
      reason: "expired_cursor",
      message: recordingBadRequestRefusals.expired_cursor,
      exit_code: 2,
    });

    expect(incomparable.status).toBe(400);
    expect(await incomparable.json()).toMatchObject({
      _tag: "RecordingBadRequest",
      reason: "app_mismatch",
      message: recordingBadRequestRefusals.app_mismatch,
      exit_code: 2,
    });

    expect(runsUnavailable.status).toBe(503);
    expect(await runsUnavailable.json()).toMatchObject({
      _tag: "ServiceUnavailable",
      reason: "queue_full",
      message: recordingUnavailableRefusals.queue_full,
      exit_code: 1,
    });

    const missingEnv = harness({
      recorderReplies: {
        ingest: async () => ({ kind: "invalid_batch" }),
        show: async () => ({ kind: "missing" }),
        read: async () => ({ kind: "missing" }),
        compare: async () => ({ kind: "missing" }),
      },
    });
    const missingCall = await missingEnv.buildWebHandler();
    expect(
      (
        await missingCall(
          loopbackRequest("/diagnostics/profiler/ingest", {
            method: "POST",
            credential: sessionCred,
            body: JSON.stringify(incomingBatch),
          }),
        )
      ).status,
    ).toBe(400);
    for (const path of [
      `/diagnostics/profiler/runs/${runId}`,
      `/diagnostics/profiler/runs/${runId}/export`,
      `/diagnostics/profiler/compare?before=${runId}&after=${secondRunId}`,
    ]) {
      const reply = await missingCall(
        loopbackRequest(path, { credential: sessionCred }),
      );
      expect(reply.status).toBe(404);
      expect(await reply.json()).toMatchObject({
        _tag: "NotFound",
        message: recordingNotFoundRefusals.missing_run,
        exit_code: 3,
      });
    }
  });

  it("handles empty incomplete export at cursor=0 vs empty complete export, and 503 when recorder is absent", async () => {
    const emptyIncomplete = harness({
      recorderReplies: {
        read: async (_run, _after) => ({
          kind: "page",
          run: { ...recordedRun, admission: incompleteAdmission },
          batch_id: brandedBatchId,
          events: [],
          next: null,
          status: statusFixture,
        }),
      },
    });
    const incompleteCall = await emptyIncomplete.buildWebHandler();
    const atZero = await incompleteCall(
      loopbackRequest(`/diagnostics/profiler/runs/${runId}/export`, {
        credential: sessionCred,
      }),
    );
    expect(atZero.status).toBe(200);
    expect(await atZero.json()).toMatchObject({
      batches: [{ batch_id: batchId, events: [] }],
      next_cursor: null,
    });

    const pastEnd = await incompleteCall(
      loopbackRequest(`/diagnostics/profiler/runs/${runId}/export?cursor=5`, {
        credential: sessionCred,
      }),
    );
    expect(pastEnd.status).toBe(200);
    expect(await pastEnd.json()).toMatchObject({
      batches: [],
      next_cursor: null,
    });

    const absent = harness({ noRecorder: true });
    const absentCall = await absent.buildWebHandler();
    for (const req of [
      loopbackRequest("/diagnostics/profiler/ingest", {
        method: "POST",
        credential: sessionCred,
        body: JSON.stringify(incomingBatch),
      }),
      loopbackRequest("/diagnostics/profiler/runs", {
        credential: sessionCred,
      }),
      loopbackRequest(`/diagnostics/profiler/runs/${runId}`, {
        credential: sessionCred,
      }),
      loopbackRequest(`/diagnostics/profiler/runs/${runId}/export`, {
        credential: sessionCred,
      }),
      loopbackRequest(
        `/diagnostics/profiler/compare?before=${runId}&after=${secondRunId}`,
        { credential: sessionCred },
      ),
    ]) {
      const reply = await absentCall(req);
      expect(reply.status).toBe(503);
      expect(await reply.json()).toMatchObject({
        _tag: "ServiceUnavailable",
        reason: "unavailable",
      });
    }
  });
});
