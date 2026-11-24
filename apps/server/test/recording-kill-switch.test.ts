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

import { recordingUnavailableRefusals } from "@todo/profiler";
import { type Authority, FeedWake, type Store } from "@todo/store";
import { Effect } from "effect";
import { serverConfig } from "../src/config.ts";
import {
  DiagnosticsCollector,
  profilerSource,
  recorderTrouble,
} from "../src/diagnostics/index.ts";
import { replayCoverage } from "../src/feed/coverage.ts";
import { createCursorCodec } from "../src/feed/cursor.ts";
import { viewClock } from "../src/feed/view-clock.ts";
import { webHandler } from "../src/http/router.ts";
import { httpSpans, traceRequest } from "../src/http/tracing.ts";

const sessionCred = "ses_valid_owner_session";
const runId = "11111111-1111-4111-8111-111111111111";
const secondRunId = "22222222-2222-4222-8222-222222222222";
const batchId = "33333333-3333-4333-8333-333333333333";

const emptyStoreFacts = {
  profiles: { active: [], deleted: [], omittedActive: 0, omittedDeleted: 0 },
  bytes: { database_bytes: 4096, wal_bytes: 0, attachment_store_bytes: 0 },
  snapshots: [],
  attachments: { external_id_tasks: 0, attachments: 0 },
  generation: "initial",
  journalPending: false,
  tables: [],
  entities: { profiles: [], omitted: 0 },
  counts: { total: 0, committed: 0, rejected: 0 },
  lastMinute: 0,
  recent: [],
  credentials: { credentials: [], total: 0 },
  pendingReminders: 0,
  lastReminderFired: null,
};

describe("TODO_DIAGNOSTICS_RECORDING=0 kill switch", () => {
  it("disables recording strictly when TODO_DIAGNOSTICS_RECORDING is literal '0'", () => {
    const baseEnv = { TODO_DB: "/tmp/todo-kill-switch-test.db" };
    expect(serverConfig(baseEnv).recordingEnabled).toBe(true);
    expect(
      serverConfig({ ...baseEnv, TODO_DIAGNOSTICS_RECORDING: "1" })
        .recordingEnabled,
    ).toBe(true);
    expect(
      serverConfig({ ...baseEnv, TODO_DIAGNOSTICS_RECORDING: "false" })
        .recordingEnabled,
    ).toBe(true);
    expect(
      serverConfig({ ...baseEnv, TODO_DIAGNOSTICS_RECORDING: " 0" })
        .recordingEnabled,
    ).toBe(true);
    expect(
      serverConfig({ ...baseEnv, TODO_DIAGNOSTICS_RECORDING: "0" })
        .recordingEnabled,
    ).toBe(false);
  });

  it("suppresses Recording storage trouble rows when recording is disabled by config", () => {
    expect(recorderTrouble(undefined, true)).toHaveLength(1);
    expect(recorderTrouble(undefined, false)).toEqual([]);
    expect(
      recorderTrouble(
        {
          condition: "unavailable",
          reason: "disabled",
          failures: 3,
          dropped_batches: 2,
          dropped_events: 5,
        },
        false,
      ),
    ).toEqual([]);
  });

  it("omits profiler and Recording storage trouble from GET /diagnostics while returning 503 unavailable on profiler routes", async () => {
    const spans = httpSpans();
    const collector = new DiagnosticsCollector();
    const permit = () => "current-owner-session" as const;
    const authority: Pick<Authority, "diagnosticsRead" | "ownerPermit"> = {
      diagnosticsRead(credential) {
        if (credential !== sessionCred) {
          spans.observe({
            stage: "authentication",
            start_ms: 0,
            duration_ms: 0.2,
            outcome: "refused",
          });
          return { kind: "auth_refused", detail: "invalid_credential" };
        }
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.25,
          outcome: "completed",
        });
        return {
          kind: "read",
          value: emptyStoreFacts as never,
          time: Date.now(),
        };
      },
      ownerPermit(credential) {
        return credential === sessionCred ? permit() : "denied";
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

    const runtime = await Effect.runPromise(
      Effect.scoped(
        webHandler({
          authority: authority as Authority,
          store: {} as Store,
          spans,
          build: "test-build",
          feeds,
          allowedHosts: new Set(["127.0.0.1"]),
          diagnostics: {
            collector,
            nextWakeAt: () => null,
            profiler: profilerSource(undefined, authority.ownerPermit),
            recorderTrouble: () => recorderTrouble(undefined, false),
          },
          profilerRecorder: undefined,
        }),
      ),
    );
    const handle = (request: Request) =>
      traceRequest(request, () => runtime(request));

    const diag = await handle(
      new Request("http://127.0.0.1:4311/diagnostics?detail=true", {
        method: "GET",
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
        },
      }),
    );
    expect(diag.status).toBe(200);
    expect(diag.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
    expect(diag.headers.get("server-timing")).toContain("todo-handler;dur=");
    expect(diag.headers.get("server-timing")).toContain("todo-auth;dur=");
    const snapshot = (await diag.json()) as {
      profiler?: unknown;
      errors: Array<{ route: string; code: string }>;
    };
    expect(snapshot.profiler).toBeUndefined();
    expect(
      snapshot.errors.some((entry) => entry.route === "Recording storage"),
    ).toBe(false);

    const profilerCalls: Request[] = [
      new Request("http://127.0.0.1:4311/diagnostics/profiler/ingest", {
        method: "POST",
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          schema_version: 1,
          batch_id: batchId,
          run: {
            run_id: runId,
            app: "cli",
            build_id: "deadbeef",
            contract_id: "unknown",
          },
          events: [
            {
              schema_version: 1,
              run_id: runId,
              process_role: "cli",
              build_id: "deadbeef",
              contract_id: "unknown",
              category: {
                inventory_id: "I07",
                subtype: "task.selection.pointer",
              },
              mode: "headless",
              input_kind: "command",
              workload: "warm",
              sequence: 1,
              monotonic_ms: 10,
              clock_unit: "ms",
              trace_id: "44444444-4444-4444-8444-444444444444",
              span_id: "55555555-5555-4555-8555-555555555555",
              action_id: "66666666-6666-4666-8666-666666666666",
              request_id: "77777777-7777-4777-8777-777777777777",
              name: "request.started",
              method: "GET",
              operation: "tasks.list",
            },
          ],
        }),
      }),
      new Request("http://127.0.0.1:4311/diagnostics/profiler/runs", {
        method: "GET",
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
        },
      }),
      new Request(`http://127.0.0.1:4311/diagnostics/profiler/runs/${runId}`, {
        method: "GET",
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
        },
      }),
      new Request(
        `http://127.0.0.1:4311/diagnostics/profiler/runs/${runId}/export`,
        {
          method: "GET",
          headers: {
            host: "127.0.0.1:4311",
            authorization: `Bearer ${sessionCred}`,
          },
        },
      ),
      new Request(
        `http://127.0.0.1:4311/diagnostics/profiler/compare?before=${runId}&after=${secondRunId}`,
        {
          method: "GET",
          headers: {
            host: "127.0.0.1:4311",
            authorization: `Bearer ${sessionCred}`,
          },
        },
      ),
    ];

    for (const request of profilerCalls) {
      const reply = await handle(request);
      expect(reply.status).toBe(503);
      expect(await reply.json()).toMatchObject({
        _tag: "ServiceUnavailable",
        reason: "unavailable",
        message: recordingUnavailableRefusals.unavailable,
      });
    }
  });
});
