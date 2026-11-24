import { Database } from "bun:sqlite";
import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { CONTRACT_MAJOR_HEADER, type CredentialInfo } from "@todo/contract";
import { vi } from "vitest";

vi.mock("@todo/contract/openapi.json", () => ({
  default: readFileSync(
    new URL("../../../packages/contract/openapi.json", import.meta.url),
    "utf8",
  ),
}));

import { ProfileId, type TaskId, type Version } from "@todo/domain";
import {
  buildProfiler,
  buildProfilerSample,
  type DiagnosticLoss,
  type DiagnosticsSnapshot,
  diagnosticEncodedBytes,
  diagnosticsBudgetBytes,
  diagnosticsDetailBudgetBytes,
  diagnosticUnobserved,
  emptyRecordingAdmission,
  type RecordingComparison,
  traceHeaders,
} from "@todo/profiler";
import {
  createServerEventBuilder,
  RecorderQueue,
  type RecorderWorkerLike,
  recordingLimits,
  serverRunSummary,
} from "@todo/profiler/recorder";
import { type Authority, FeedWake, type Store } from "@todo/store";
import { Effect, Schema } from "effect";
import { append } from "../../../packages/profiler/src/recorder/append.ts";
import { prepareBatch } from "../../../packages/profiler/src/recorder/metadata.ts";
import {
  type RecorderRequest,
  type WorkerReply,
  workerKind,
} from "../../../packages/profiler/src/recorder/protocol.ts";
import {
  compareRuns,
  showRun,
} from "../../../packages/profiler/src/recorder/read.ts";
import { ddl } from "../../../packages/profiler/src/recorder/schema.ts";
import {
  recentSpans,
  windowSummary,
} from "../../../packages/profiler/src/recorder/summary.ts";
import {
  DiagnosticsCollector,
  recorderTrouble,
} from "../src/diagnostics/index.ts";
import { replayCoverage } from "../src/feed/coverage.ts";
import { createCursorCodec } from "../src/feed/cursor.ts";
import { StreamDeliveryTracker } from "../src/feed/delivery.ts";
import { viewClock } from "../src/feed/view-clock.ts";
import { webHandler } from "../src/http/router.ts";
import { httpSpans } from "../src/http/tracing.ts";
import { type JobClock, job } from "../src/job.ts";

const sessionCred = "ses_valid_owner_session";
const work = ProfileId.make("work");
const buildA = "a".repeat(64);
const buildB = "b".repeat(64);
const contractHash = "c".repeat(64);
const engine = {
  version: "3.54.1",
  sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
};
const comparison: RecordingComparison = {
  fixture_hash: "1".repeat(64),
  script_hash: "2".repeat(64),
  environment_hash: "3".repeat(64),
  configuration: "release",
  render_stage: "stdout_drain",
  concurrency: 1,
};

const zeroLoss: DiagnosticLoss = {
  dropped_batches: 0,
  dropped_events: 0,
  expired_events: 0,
  capacity_events: 0,
  storage_failures: 0,
  duplicate_batches: 0,
  admission_bytes: 0,
};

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

const emptyStoreFacts = {
  profiles: { active: [], deleted: [], omittedActive: 0, omittedDeleted: 0 },
  bytes: { database_bytes: 4096, wal_bytes: 0, attachment_store_bytes: 0 },
  snapshots: [],
  attachments: { external_id_tasks: 0, attachments: 0 },
  generation: "gen-live-8e",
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

class InMemoryWorker implements RecorderWorkerLike {
  readonly listeners = new Map<string, Set<(arg: unknown) => void>>();
  readonly posted: RecorderRequest[] = [];
  private nextIndex = 0;

  on(event: "message", listener: (message: WorkerReply) => void): unknown;
  on(event: "error", listener: () => void): unknown;
  on(event: "exit", listener: () => void): unknown;
  on(
    event: string,
    listener: ((message: WorkerReply) => void) | (() => void),
  ): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as (arg: unknown) => void);
  }

  reply(message: WorkerReply) {
    for (const listener of this.listeners.get("message") ?? []) {
      listener(message);
    }
  }

  drain(result: Extract<WorkerReply, { kind: "reply" }>["result"]) {
    while (this.nextIndex < this.posted.length) {
      const req = this.posted[this.nextIndex++];
      if (req && req.command.kind !== "close") {
        this.reply({ kind: "reply", id: req.id, result });
      }
    }
  }

  postMessage(message: RecorderRequest) {
    this.posted.push(message);
    if (message.command.kind === "close") {
      queueMicrotask(() =>
        this.reply({
          kind: "reply",
          id: message.id,
          result: { kind: "closed" },
        }),
      );
    }
  }

  ref() {}
  unref() {}
  async terminate() {
    return 0;
  }
}

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (accumulated: string) => boolean,
) {
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + 5_000;
  while (!predicate(text)) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for SSE chunk:\n${text}`);
    }
    const chunk = await reader.read();
    if (chunk.done) break;
    text += decoder.decode(chunk.value, { stream: true });
  }
  return text;
}

describe("M6-8e objective proof & bounded diagnostics", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("summarizes HTTP routes, SSE stream.delivery, and scheduler jobs from SQLite, enforces Q2a loss/isolation, and validates compareRuns Q2b", async () => {
    const db = new Database(":memory:");
    db.exec(ddl);

    const serverRunId = "11111111-1111-4111-8111-111111111111";
    const builder = createServerEventBuilder(
      {
        run_id: serverRunId,
        app: "server",
        build_id: buildA,
        contract_id: contractHash,
      },
      engine,
    );

    const baseMs = 1_000_000_000;
    let tick = 0;
    const persist = (rawJson: string | null) => {
      if (!rawJson) return;
      const now = baseMs + tick++ * 5;
      const batch = prepareBatch(rawJson, engine, recordingLimits, true);
      if (!batch) throw new Error(`Invalid batch JSON: ${rawJson}`);
      const receipt = append(db, recordingLimits, batch, now, false);
      if (receipt.kind !== "stored") {
        throw new Error(`Expected stored receipt, got ${receipt.kind}`);
      }
    };

    const spans = httpSpans((sample, joins, role) => {
      persist(builder.spanBatch(sample, joins, role));
    });
    const streamDelivery = new StreamDeliveryTracker((event, joins) => {
      persist(builder.eventBatch(event, joins, "server"));
    });

    const wake = new FeedWake();
    const feedsController = new AbortController();
    const publicGen = "gen-8e-live";
    let latestSeq = 1;
    const committedEntries: unknown[] = [];
    const createdAt = "2026-11-24T16:00:00.000Z";
    const deliver = <T>(value: T) =>
      ({
        kind: "prepared",
        deliver: (fn: (input: T) => unknown) => ({
          kind: "delivered",
          value: fn(value),
        }),
      }) as const;

    const authority = {
      whoami(credential: string) {
        if (credential !== sessionCred) {
          spans.observe({
            stage: "authentication",
            start_ms: 0,
            duration_ms: 0.2,
            outcome: "refused",
          });
          return {
            kind: "auth_refused",
            detail: "invalid_credential",
          } as const;
        }
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.2,
          outcome: "completed",
        });
        return { kind: "credential", credential: sessionInfo } as const;
      },
      listProfiles() {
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
      feed: {
        open({ credential }: { credential: string; profile: ProfileId }) {
          if (credential !== sessionCred) {
            return { kind: "auth_refused", detail: "invalid_credential" };
          }
          return {
            kind: "opened",
            grant: { profile: work } as never,
            close: () => {},
          };
        },
        position() {
          return deliver({
            scope: "present",
            position: {
              generation: 1,
              through: { generation: publicGen, seq: latestSeq },
              legacy: { seq: latestSeq, restore_seq: 0 },
            },
          });
        },
        cut() {
          return deliver({
            kind: "cut",
            position: {
              generation: 1,
              through: { generation: publicGen, seq: latestSeq },
              legacy: { seq: latestSeq, restore_seq: 0 },
            },
            facts: {
              profile: {
                id: work,
                name: "Work",
                created_at: createdAt,
                updated_at: createdAt,
              },
              tasks: [],
              projects: [],
              tags: [],
              dependencies: [],
              series: [],
            },
          });
        },
        batch(_grant: unknown, { after }: { after: number }) {
          const matching = (
            committedEntries as readonly { seq: number }[]
          ).filter((entry) => entry.seq > after);
          return deliver({
            kind: "batch",
            crossedGeneration: false,
            position: {
              generation: 1,
              through: { generation: publicGen, seq: latestSeq },
              legacy: { seq: latestSeq, restore_seq: 0 },
            },
            scannedThrough: latestSeq,
            entries: matching,
          });
        },
      },
    } as unknown as Authority;

    try {
      const runtime = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* webHandler({
              authority,
              store: {
                readCut: () => ({
                  value: undefined,
                  marker: { generation: 1, seq: 1 },
                }),
              } as unknown as Store,
              spans,
              build: "test-build",
              allowedHosts: new Set(["127.0.0.1"]),
              feeds: {
                signal: feedsController.signal,
                wake,
                delivery: streamDelivery,
                patch: {
                  codec: createCursorCodec(
                    createSecretKey(Buffer.alloc(32, 3)),
                  ),
                  coverage: replayCoverage(spans.observe),
                  clock: viewClock,
                  observe: spans.observe,
                },
              },
            });

            // Exercise HTTP routes (200s and unmatched 404).
            for (const [method, path] of [
              ["GET", "/health"],
              ["GET", "/health"],
              ["GET", "/auth/session"],
              ["GET", "/profiles"],
              ["GET", "/profiles/work/tasks"],
              ["GET", "/missing-route"],
            ] as const) {
              yield* Effect.promise(() =>
                handle(
                  new Request(`http://127.0.0.1:4311${path}`, {
                    method,
                    headers: {
                      host: "127.0.0.1:4311",
                      authorization: `Bearer ${sessionCred}`,
                    },
                  }),
                ),
              );
            }

            // Exercise live SSE /events + /patches delivery correlation.
            const eventsAbort = new AbortController();
            const patchesAbort = new AbortController();
            const evRes = yield* Effect.promise(() =>
              handle(
                new Request("http://127.0.0.1:4311/profiles/work/events", {
                  signal: eventsAbort.signal,
                  headers: {
                    host: "127.0.0.1:4311",
                    authorization: `Bearer ${sessionCred}`,
                    "last-event-id": "1",
                    "x-todo-generation": publicGen,
                  },
                }),
              ),
            );
            const evReader = evRes.body?.getReader();
            if (!evReader) throw new Error("Expected /events body reader");
            yield* Effect.promise(() =>
              readUntil(evReader, (t) => t.includes("event: ready")),
            );

            const patchRes = yield* Effect.promise(() =>
              handle(
                new Request("http://127.0.0.1:4311/profiles/work/patches", {
                  signal: patchesAbort.signal,
                  headers: {
                    host: "127.0.0.1:4311",
                    authorization: `Bearer ${sessionCred}`,
                  },
                }),
              ),
            );
            const patchReader = patchRes.body?.getReader();
            if (!patchReader) throw new Error("Expected /patches body reader");
            yield* Effect.promise(() =>
              readUntil(patchReader, (t) => t.includes("event: bootstrap")),
            );

            latestSeq = 2;
            committedEntries.push({
              seq: 2,
              actor: "scheduler",
              profile: work,
              from_version: null,
              to_version: null,
              outcome: "committed",
              reason: null,
              event: {
                entity_version: 1,
                occurred_at: "2026-11-24T16:00:01.000Z",
                kind: "ReminderFired",
                task_id: "task-8e" as TaskId,
                due_at: "2026-11-24T16:00:01.000Z",
                task_version: 1 as Version,
                title: "Objective proof reminder",
              },
            });
            wake.signal();
            yield* Effect.promise(() =>
              readUntil(evReader, (t) =>
                t.includes("Objective proof reminder"),
              ),
            );
            yield* Effect.promise(() =>
              readUntil(patchReader, (t) => t.includes("event: patch")),
            );
            eventsAbort.abort();
            patchesAbort.abort();
            feedsController.abort();
            yield* Effect.promise(() => evReader.cancel());
            yield* Effect.promise(() => patchReader.cancel());

            // Exercise all 3 scheduler job operations cleanly + 1 failed reminder pass.
            const fixedClock: JobClock = {
              now: () => Date.UTC(2026, 10, 24, 16, 0, 2),
              sleep: () => Effect.void,
            };
            for (const op of [
              "snapshots",
              "credentials",
              "reminders",
            ] as const) {
              job({
                operation: op,
                observe: spans.observe,
                clock: fixedClock,
                run: () => {
                  spans.observeStorage({
                    operation: "write",
                    engine,
                    stage: "wal.begin",
                    start_ms: 1,
                    duration_ms: 0.4,
                    outcome: "completed",
                    metadata: { busy_count: 0 },
                  });
                  return true;
                },
                wait: () => 500,
                retry: 1_000,
              }).tick();
            }
          }),
        ),
      );
      void runtime;

      const cutoff = baseMs - recordingLimits.retentionMs;
      const shown = showRun(db, cutoff, serverRunId, 0);
      expect(shown.kind).toBe("show");
      if (shown.kind === "show") {
        expect(shown.sequence_gaps).toBe(0);
        expect(shown.clock_discontinuities).toBe(0);
      }

      const srv = serverRunSummary(db, cutoff, serverRunId, 0);
      expect(srv.kind).toBe("server_summary");
      if (srv.kind === "server_summary") {
        expect(srv.summary.incomplete).toBe(false);
        expect(srv.summary.sequence_gaps).toBe(0);
        expect(srv.summary.routes.map((r) => r.operation)).toEqual([
          "auth",
          "health",
          "profiles",
          "stream",
          "tasks.list",
          "unmatched",
        ]);
        expect(
          srv.summary.routes.find((r) => r.operation === "health"),
        ).toMatchObject({
          starts: 2,
          completed_samples: 2,
          evidence: "sparse",
        });
        expect(srv.summary.jobs.map((j) => j.operation)).toEqual([
          "credentials",
          "reminders",
          "snapshots",
        ]);
        expect(srv.summary.stream_delivery).toMatchObject({
          commit_seen: 2,
          transport_handoff: 2,
          unhanded_frames: 0,
          unique_receipts: 1,
        });
        expect(srv.summary.stream_delivery.total_bytes).toBeGreaterThan(0);
      }

      // Now add two comparable CLI runs (with clean sequences vs post-scan gap) and verify client isolation + Q2b.
      const cliBefore = "22222222-2222-4222-8222-222222222222";
      const cliAfterClean = "33333333-3333-4333-8333-333333333333";
      const cliAfterGapped = "44444444-4444-4444-8444-444444444444";
      const action1 = "55555555-5555-4555-8555-555555555555";
      const makeCli = (
        id: string,
        build: string,
        sequences: [number, number],
      ) => {
        const events = [
          {
            schema_version: 1 as const,
            run_id: id,
            process_role: "cli" as const,
            build_id: build,
            contract_id: contractHash,
            mode: "terminal" as const,
            input_kind: "command" as const,
            workload: "warm" as const,
            category: { inventory_id: "C02", subtype: "list" },
            sequence: sequences[0],
            monotonic_ms: 10,
            clock_unit: "ms" as const,
            trace_id: id,
            span_id: action1,
            action_id: action1,
            name: "ui.input.observed" as const,
          },
          {
            schema_version: 1 as const,
            run_id: id,
            process_role: "cli" as const,
            build_id: build,
            contract_id: contractHash,
            mode: "terminal" as const,
            input_kind: "command" as const,
            workload: "warm" as const,
            category: { inventory_id: "C02", subtype: "list" },
            sequence: sequences[1],
            monotonic_ms: 22,
            clock_unit: "ms" as const,
            trace_id: id,
            span_id: action1,
            action_id: action1,
            name: "ui.result.committed" as const,
            duration_ms: 12,
            outcome: "completed" as const,
            render_stage: "stdout_drain" as const,
            correct: true,
          },
        ];
        const b = prepareBatch(
          JSON.stringify({
            schema_version: 1,
            batch_id: id,
            run: {
              run_id: id,
              app: "cli",
              build_id: build,
              contract_id: contractHash,
              comparison,
              admission: emptyRecordingAdmission(),
            },
            events,
          }),
          engine,
          recordingLimits,
          false,
        );
        if (!b) throw new Error("Expected valid CLI batch");
        append(db, recordingLimits, b, baseMs + 500, false);
      };

      makeCli(cliBefore, buildA, [1, 2]);
      makeCli(cliAfterClean, buildB, [1, 2]);
      makeCli(cliAfterGapped, buildB, [1, 3]);

      // Q2a: extra global queue loss marks `serverRunSummary` of server run incomplete,
      // while leaving CLI run completely unaffected!
      const extraLoss = { ...zeroLoss, dropped_batches: 2, dropped_events: 4 };
      const degradedServer = serverRunSummary(
        db,
        cutoff,
        serverRunId,
        0,
        extraLoss,
      );
      expect(degradedServer.kind).toBe("server_summary");
      if (degradedServer.kind === "server_summary") {
        expect(degradedServer.summary.loss_incomplete).toBe(true);
        expect(degradedServer.summary.routes[0]?.evidence).toBe("incomplete");
        expect(degradedServer.summary.routes[0]?.fraction_by_20_ms).toBeNull();
      }
      const isolatedCli = showRun(db, cutoff, cliAfterClean, 0);
      expect(isolatedCli.kind).toBe("show");
      if (isolatedCli.kind === "show") {
        expect(isolatedCli.summary[0]?.evidence).toBe("sparse");
        expect(isolatedCli.summary[0]?.fraction_by_20_ms).toBe(1);
      }

      // Q2b: compareRuns passes on complete pair, refuses post-scan gapped pair, and preserves recording_changed!
      expect(
        compareRuns(db, cutoff, cliBefore, cliAfterClean, 0),
      ).toMatchObject({ kind: "compare", comparable: true });
      expect(compareRuns(db, cutoff, cliBefore, cliAfterGapped, 0)).toEqual({
        kind: "incomparable",
        reason: "incomplete_run",
      });
      let dvCalls = 0;
      expect(
        compareRuns(db, cutoff, cliBefore, cliAfterGapped, 0, {
          dataVersion: () => (++dvCalls <= 3 ? 1 : 2),
        }),
      ).toEqual({ kind: "recording_changed" });
    } finally {
      db.close();
    }
  });

  it("keeps HTTP non-blocking under RecorderQueue overflow/failure and satisfies GET /diagnostics 49,152/65,536B budgets with Q3/Q4 surfacing", async () => {
    const workers: InMemoryWorker[] = [];
    const queue = new RecorderQueue(
      new URL("file:///worker.ts"),
      {
        kind: workerKind,
        taskDatabase: "/tmp/todo.db",
        engine,
        limits: { ...recordingLimits, pendingBatches: 2 },
      },
      () => 1_700_000_000_000,
      {
        createWorker: () => {
          const w = new InMemoryWorker();
          workers.push(w);
          return w;
        },
        monotonic: () => 1_000,
      },
    );
    const worker = workers[0];
    if (!worker) throw new Error("Expected worker");
    worker.reply({ kind: "ready" });

    const builder = createServerEventBuilder(
      {
        run_id: "77777777-7777-4777-8777-777777777777",
        app: "server",
        build_id: buildA,
        contract_id: contractHash,
      },
      engine,
    );
    const spans = httpSpans((sample, joins, role) => {
      const rawJson = builder.spanBatch(sample, joins, role);
      if (!rawJson) return;
      const batch = prepareBatch(rawJson, engine, recordingLimits, true);
      if (!batch) return;
      void queue.submit({ kind: "ingest", batch: batch as never });
    });

    const collector = new DiagnosticsCollector();
    // Flood latency & error rings beyond display limits to verify byte-budget trimming.
    for (let i = 0; i < 80; i++) {
      collector.record(
        `GET /synthetic/route-${i}`,
        25 + (i % 10),
        i < 20 ? 500 : 200,
      );
    }

    const db = new Database(":memory:");
    db.exec(ddl);
    const runId = "77777777-7777-4777-8777-777777777777";
    const now = 1_000_000_000;
    const seedBuilder = createServerEventBuilder(
      {
        run_id: runId,
        app: "server",
        build_id: buildA,
        contract_id: contractHash,
      },
      engine,
    );
    for (let i = 0; i < 40; i++) {
      const raw = seedBuilder.spanBatch(
        {
          stage: "handler",
          start_ms: i,
          duration_ms: 25 + i,
          outcome: i % 5 === 0 ? "failed" : "completed",
          metadata: { operation: "tasks.list" },
        },
        {
          trace_id: "88888888-8888-4888-8888-888888888888" as never,
          request_id: "99999999-9999-4999-8999-999999999999" as never,
        },
        "server",
      );
      if (raw) {
        const b = prepareBatch(raw, engine, recordingLimits, true);
        if (b) append(db, recordingLimits, b, now + i, false);
      }
    }

    const authority: Pick<
      Authority,
      "diagnosticsRead" | "ownerPermit" | "whoami"
    > = {
      diagnosticsRead(credential) {
        if (credential !== sessionCred) {
          return { kind: "auth_refused", detail: "invalid_credential" };
        }
        return {
          kind: "read",
          value: emptyStoreFacts as never,
          time: Date.now(),
        };
      },
      ownerPermit(credential) {
        return credential === sessionCred ? "current-owner-session" : "denied";
      },
      whoami(credential) {
        if (credential !== sessionCred) {
          return { kind: "auth_refused", detail: "invalid_credential" };
        }
        return { kind: "credential", credential: sessionInfo };
      },
    };

    try {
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
            allowedHosts: new Set(["127.0.0.1"]),
            feeds: {
              signal: new AbortController().signal,
              wake: new FeedWake(),
              patch: {
                codec: createCursorCodec(createSecretKey(Buffer.alloc(32, 5))),
                coverage: replayCoverage(spans.observe),
                clock: viewClock,
                observe: spans.observe,
              },
            },
            diagnostics: {
              collector,
              nextWakeAt: () => null,
              recorderTrouble: () => recorderTrouble(queue.status(), true),
              profiler: async (_cred, detail) => {
                const status = queue.status();
                const summary = windowSummary(
                  db,
                  runId,
                  now - recordingLimits.retentionMs,
                );
                summary.loss.dropped_batches += status.dropped_batches;
                summary.loss.dropped_events += status.dropped_events;
                summary.loss.storage_failures += status.failures;
                const prof = buildProfiler(runId, summary, true);
                if (!prof || !detail) return prof;
                const recent = recentSpans(
                  db,
                  runId,
                  now - recordingLimits.retentionMs,
                  32,
                );
                const sample = buildProfilerSample(runId, recent);
                return sample ? { ...prof, detail: sample } : prof;
              },
            },
          }),
        ),
      );

      // Fire HTTP burst while fake worker stalls (pendingBatches = 2 overflows -> queue_full).
      // HTTP responses MUST succeed immediately without blocking on worker!
      for (let i = 0; i < 6; i++) {
        const res = await handle(
          new Request("http://127.0.0.1:4311/health", {
            headers: { host: "127.0.0.1:4311" },
          }),
        );
        expect(res.status).toBe(200);
        expect(res.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
      }
      expect(queue.status().dropped_batches).toBeGreaterThan(0);

      // Drain queued requests with a held_reader failure, then inspect GET /diagnostics.
      worker.drain({ kind: "held_reader" });
      // Next reply arrives asynchronously after queue drains: ensure trouble reports held_reader & loss.
      const compactRes = await handle(
        new Request("http://127.0.0.1:4311/diagnostics", {
          headers: {
            host: "127.0.0.1:4311",
            authorization: `Bearer ${sessionCred}`,
            [traceHeaders.trace]: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          },
        }),
      );
      expect(compactRes.status).toBe(200);
      const compact = (await compactRes.json()) as DiagnosticsSnapshot;
      expect(diagnosticEncodedBytes(compact)).toBeLessThanOrEqual(
        diagnosticsBudgetBytes,
      );
      expect(compact.profiler?.unobserved).toEqual([...diagnosticUnobserved]);
      expect(compact.profiler?.unobserved).not.toContain("entry");
      expect(compact.profiler?.unobserved).not.toContain("writer_lock_wait");
      expect(compact.profiler?.unobserved).not.toContain("stream_delivery");
      expect(compact.profiler?.loss.dropped_batches).toBeGreaterThan(0);
      const trouble = compact.errors.find(
        (row) => row.route === "Recording storage",
      );
      expect(trouble?.code).toContain("held_reader");

      const detailRes = await handle(
        new Request("http://127.0.0.1:4311/diagnostics?detail=true", {
          headers: {
            host: "127.0.0.1:4311",
            authorization: `Bearer ${sessionCred}`,
          },
        }),
      );
      expect(detailRes.status).toBe(200);
      const detailed = (await detailRes.json()) as DiagnosticsSnapshot;
      expect(diagnosticEncodedBytes(detailed)).toBeLessThanOrEqual(
        diagnosticsDetailBudgetBytes,
      );
      expect(detailed.profiler?.detail?.recent.length).toBeGreaterThan(0);

      // Clean recovery on a fresh queue after held_reader clears back to reason: null.
      const recoveringQueue = new RecorderQueue(
        new URL("file:///worker.ts"),
        {
          kind: workerKind,
          taskDatabase: "/tmp/todo.db",
          engine,
          limits: recordingLimits,
        },
        () => 1_700_000_000_000,
        {
          createWorker: () => {
            const w = new InMemoryWorker();
            workers.push(w);
            return w;
          },
          monotonic: () => 2_000,
        },
      );
      const cleanWorker = workers.at(-1);
      if (!cleanWorker) throw new Error("Expected cleanWorker");
      cleanWorker.reply({ kind: "ready" });
      const rawRecovery = builder.spanBatch(
        {
          stage: "entry",
          start_ms: 0,
          duration_ms: 1,
          outcome: "completed",
          metadata: { operation: "health", first_use: true },
        },
        { trace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never },
        "server",
      );
      if (!rawRecovery) throw new Error("Expected recovery batch JSON");
      const b = prepareBatch(rawRecovery, engine, recordingLimits, true);
      if (!b) throw new Error("Expected prepared recovery batch");
      const pHeld = recoveringQueue.submit({
        kind: "ingest",
        batch: b as never,
      });
      const reqHeld = cleanWorker.posted[0];
      if (!reqHeld) throw new Error("Expected reqHeld");
      cleanWorker.reply({
        kind: "reply",
        id: reqHeld.id,
        result: { kind: "held_reader" },
      });
      await pHeld;
      expect(recorderTrouble(recoveringQueue.status(), true)).toHaveLength(1);

      const pStored = recoveringQueue.submit({
        kind: "ingest",
        batch: b as never,
      });
      const reqStored = cleanWorker.posted[1];
      if (!reqStored) throw new Error("Expected reqStored");
      cleanWorker.reply({
        kind: "reply",
        id: reqStored.id,
        result: {
          kind: "stored",
          duplicate: false,
          events: 1,
          admission: emptyRecordingAdmission(),
          status: {
            bytes: 4096,
            queued_bytes: 0,
            batches: 1,
            loss: zeroLoss,
            admission_bytes: 4096,
          },
        },
      });
      await pStored;
      expect(recorderTrouble(recoveringQueue.status(), true)).toEqual([]);

      worker.drain({ kind: "held_reader" });
      await queue.close();
      await recoveringQueue.close();
    } finally {
      db.close();
    }
  });
});
