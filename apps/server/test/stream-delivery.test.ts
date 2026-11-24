import { Database } from "bun:sqlite";
import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";

vi.mock("@todo/contract/openapi.json", () => ({
  default: readFileSync(
    new URL("../../../packages/contract/openapi.json", import.meta.url),
    "utf8",
  ),
}));

import { ProfileId, type TaskId, type Version } from "@todo/domain";
import {
  type DiagnosticRequestId,
  type DiagnosticRunId,
  type DiagnosticTraceId,
  type readTraceJoins,
  traceHeaders,
} from "@todo/profiler";
import {
  createServerEventBuilder,
  recordingLimits,
  type ServerProcessRole,
  type StreamDeliveryEvent,
} from "@todo/profiler/recorder";
import { type Authority, FeedWake, type Store } from "@todo/store";
import { Effect, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import { append } from "../../../packages/profiler/src/recorder/append.ts";
import { prepareBatch } from "../../../packages/profiler/src/recorder/metadata.ts";
import { showRun } from "../../../packages/profiler/src/recorder/read.ts";
import { ddl } from "../../../packages/profiler/src/recorder/schema.ts";
import {
  recentSpans,
  windowSummary,
} from "../../../packages/profiler/src/recorder/summary.ts";
import { feedResponse, type Publications } from "../src/feed/connection.ts";
import { replayCoverage } from "../src/feed/coverage.ts";
import { createCursorCodec } from "../src/feed/cursor.ts";
import { StreamDeliveryTracker } from "../src/feed/delivery.ts";
import { viewClock } from "../src/feed/view-clock.ts";
import { webHandler } from "../src/http/router.ts";
import { httpSpans } from "../src/http/tracing.ts";
import { type JobClock, job } from "../src/job.ts";

const uuidV4Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sessionCred = "ses_valid_owner_session";
const work = ProfileId.make("work");

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (accumulated: string) => boolean,
) {
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + 5_000;
  while (!predicate(text)) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for SSE chunk. Accumulated:\n${text}`);
    }
    const chunk = await reader.read();
    if (chunk.done) break;
    text += decoder.decode(chunk.value, { stream: true });
  }
  return text;
}

describe("M6-8d SSE stream.delivery measurement", () => {
  it("tracks bounded 512-entry LRU commit_receipts across streams, enforces single transport_handoff, and isolates observer errors", () => {
    const events: {
      event: StreamDeliveryEvent;
      joins: ReturnType<typeof readTraceJoins>;
    }[] = [];
    const tracker = new StreamDeliveryTracker((event, joins) => {
      events.push({ event, joins });
    });

    const firstReceipt = tracker.receiptFor("gen-1", 0);
    expect(firstReceipt).toMatch(uuidV4Pattern);
    expect(tracker.receiptFor("gen-1", 0)).toBe(firstReceipt);

    // Fill 511 more distinct keys to hit capacity = 512.
    for (let seq = 1; seq < 512; seq++) {
      tracker.receiptFor("gen-1", seq);
    }
    expect(tracker.cacheSize).toBe(512);
    tracker.receiptFor("gen-1", 512);
    expect(tracker.cacheSize).toBe(512);
    expect(() => new StreamDeliveryTracker(undefined, 0)).toThrow(RangeError);

    // Explicit LRU eviction check with capacity = 2.
    const small = new StreamDeliveryTracker(undefined, 2);
    const a = small.receiptFor("g", 1);
    const b = small.receiptFor("g", 2);
    expect(small.cacheSize).toBe(2);
    expect(small.receiptFor("g", 1)).toBe(a); // refresh key 1; key 2 becomes LRU
    small.receiptFor("g", 3); // evicts key 2
    expect(small.cacheSize).toBe(2);
    expect(small.receiptFor("g", 1)).toBe(a);
    expect(small.receiptFor("g", 2)).not.toBe(b);

    // Two concurrent streams sharing the same (generation, seq) share one commit_receipt.
    const traceA =
      "11111111-1111-4111-8111-111111111111" as typeof DiagnosticTraceId.Type;
    const reqA =
      "22222222-2222-4222-8222-222222222222" as typeof DiagnosticRequestId.Type;
    const traceB =
      "33333333-3333-4333-8333-333333333333" as typeof DiagnosticTraceId.Type;
    const reqB =
      "44444444-4444-4444-8444-444444444444" as typeof DiagnosticRequestId.Type;

    const streamA = tracker.openStream({ trace_id: traceA, request_id: reqA });
    const streamB = tracker.openStream({ trace_id: traceB, request_id: reqB });
    expect(streamA.streamId).not.toBe(streamB.streamId);
    expect(streamA.streamId).toMatch(uuidV4Pattern);

    const frameA = streamA.track("gen-shared", 77);
    const frameB = streamB.track("gen-shared", 77);
    frameA.onEnqueue(128);
    frameA.onEnqueue(999); // duplicate handoff ignored
    frameB.onEnqueue(256);

    expect(events).toHaveLength(4);
    expect(events.map((e) => e.event.stage)).toEqual([
      "commit_seen",
      "commit_seen",
      "transport_handoff",
      "transport_handoff",
    ]);
    const receipts = new Set(events.map((e) => e.event.commit_receipt));
    expect(receipts.size).toBe(1);
    expect([...receipts][0]).toMatch(uuidV4Pattern);
    expect(events[0]?.event.frame_id).not.toBe(events[1]?.event.frame_id);
    expect(events[2]?.event.bytes).toBe(128);
    expect(events[3]?.event.bytes).toBe(256);
    expect(events[2]?.joins).toEqual({
      trace_id: traceA,
      request_id: reqA,
    });

    // Throwing observer never breaks stream tracking or enqueue notification.
    const failingTracker = new StreamDeliveryTracker(() => {
      throw new Error("observer failure");
    });
    const safeStream = failingTracker.openStream();
    const safeFrame = safeStream.track("gen-err", 1);
    expect(() => safeFrame.onEnqueue(64)).not.toThrow();
  });

  it("emits transport_handoff only when feedResponse enqueues bytes and never when aborted or fence-rejected", async () => {
    const events: StreamDeliveryEvent[] = [];
    const tracker = new StreamDeliveryTracker((event) => {
      events.push(event);
    });

    const deliveredStream = tracker.openStream();
    const abortedStream = tracker.openStream();
    const abortController = new AbortController();

    async function* once(mode: "deliver" | "abort" | "stale"): Publications {
      const handle =
        mode === "deliver"
          ? deliveredStream.track("g", 1)
          : abortedStream.track("g", 2);
      if (mode === "abort") abortController.abort();
      yield {
        fence: {
          deliver: (fn: () => boolean) =>
            mode === "stale"
              ? ({ kind: "stale" } as const)
              : ({ kind: "delivered", value: fn() } as const),
        } as never,
        bytes: new TextEncoder().encode("event: operation\ndata: {}\n\n"),
        handedOff: handle.onEnqueue,
      };
      return undefined;
    }

    // 1. Aborted before deliver runs controller.enqueue -> commit_seen only, zero transport_handoff.
    const abortedRes = feedResponse({
      open: { kind: "opened", grant: {} as never, close: () => {} },
      lifetime: new AbortController(),
      request: abortController.signal,
      mode: "legacy",
      read: once("abort"),
    });
    const abortedReader =
      HttpServerResponse.toWeb(abortedRes).body?.getReader();
    await abortedReader?.read();
    await abortedReader?.cancel();

    // 2. Stale fence never calls fn() -> commit_seen only, zero transport_handoff.
    const staleRes = feedResponse({
      open: { kind: "opened", grant: {} as never, close: () => {} },
      lifetime: new AbortController(),
      request: new AbortController().signal,
      mode: "legacy",
      read: once("stale"),
    });
    const staleReader = HttpServerResponse.toWeb(staleRes).body?.getReader();
    await staleReader?.read();
    await staleReader?.cancel();

    // 3. Normal delivery calls controller.enqueue -> commit_seen + transport_handoff.
    const okRes = feedResponse({
      open: { kind: "opened", grant: {} as never, close: () => {} },
      lifetime: new AbortController(),
      request: new AbortController().signal,
      mode: "legacy",
      read: once("deliver"),
    });
    const okReader = HttpServerResponse.toWeb(okRes).body?.getReader();
    const chunk = await okReader?.read();
    expect(chunk?.done).toBe(false);
    await okReader?.cancel();

    expect(
      events.filter(
        (e) =>
          e.stream_id === abortedStream.streamId &&
          e.stage === "transport_handoff",
      ),
    ).toHaveLength(0);
    expect(
      events.filter(
        (e) =>
          e.stream_id === abortedStream.streamId && e.stage === "commit_seen",
      ),
    ).toHaveLength(2);
    expect(
      events.filter(
        (e) =>
          e.stream_id === deliveredStream.streamId &&
          e.stage === "transport_handoff",
      ),
    ).toHaveLength(1);
  });

  it("correlates /events and /patches SSE delivery on the same commit_receipt and yields zero sequence_gaps alongside HTTP and scheduler spans", async () => {
    const db = new Database(":memory:");
    db.exec(ddl);

    const engine = {
      version: "3.54.1",
      sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
    };
    const run = {
      run_id: "55555555-5555-4555-8555-555555555555",
      app: "server" as const,
      build_id: "a".repeat(64),
      contract_id: "b".repeat(64),
    };
    const runId = Schema.decodeUnknownSync(
      (await import("@todo/profiler")).DiagnosticRunId,
    )(run.run_id) as typeof DiagnosticRunId.Type;
    const builder = createServerEventBuilder(run, engine);
    const baseMs = 1_000_000_000;
    let tick = 0;

    const persistBatch = (rawJson: string | null) => {
      if (!rawJson) return;
      const now = baseMs + tick++ * 5;
      const batch = prepareBatch(rawJson, engine, recordingLimits, true);
      if (!batch) {
        throw new Error(`Expected valid batch JSON: ${rawJson}`);
      }
      const receipt = append(db, recordingLimits, batch, now);
      if (receipt.kind !== "stored") {
        throw new Error(`Expected stored receipt, got ${receipt.kind}`);
      }
    };

    const recordedEvents: {
      event: StreamDeliveryEvent;
      joins: ReturnType<typeof readTraceJoins>;
    }[] = [];

    const spans = httpSpans((sample, joins, role) => {
      persistBatch(builder.spanBatch(sample, joins, role));
    });
    const streamDelivery = new StreamDeliveryTracker((event, joins) => {
      recordedEvents.push({ event, joins });
      persistBatch(builder.eventBatch(event, joins, "server"));
    });

    const feedsController = new AbortController();
    const wake = new FeedWake();
    const publicGen = "gen-live-test";
    let latestSeq = 1;
    const committedEntries: unknown[] = [];

    const createdAt = "2026-11-24T15:00:00.000Z";
    const positionSnapshot = () => ({
      generation: 1,
      through: { generation: publicGen, seq: latestSeq },
      legacy: { seq: latestSeq, restore_seq: 0 },
    });
    const deliver = <T>(value: T) =>
      ({
        kind: "prepared",
        deliver: (fn: (input: T) => unknown) => ({
          kind: "delivered",
          value: fn(value),
        }),
      }) as const;

    const authority = {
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
            position: positionSnapshot(),
          });
        },
        cut() {
          return deliver({
            kind: "cut",
            position: positionSnapshot(),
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
            position: positionSnapshot(),
            scannedThrough: latestSeq,
            entries: matching,
          });
        },
      },
    } as unknown as Authority;

    const legacyTrace =
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as typeof DiagnosticTraceId.Type;
    const legacyRequest =
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as typeof DiagnosticRequestId.Type;
    const patchTrace =
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as typeof DiagnosticTraceId.Type;
    const patchRequest =
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as typeof DiagnosticRequestId.Type;

    try {
      await Effect.runPromise(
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
                    createSecretKey(Buffer.alloc(32, 9)),
                  ),
                  coverage: replayCoverage(spans.observe),
                  clock: viewClock,
                  observe: spans.observe,
                },
              },
            });

            // 1. Open both /events and /patches streams with explicit trace/request headers.
            const eventsAbort = new AbortController();
            const patchesAbort = new AbortController();

            const eventsRes = yield* Effect.promise(() =>
              handle(
                new Request("http://127.0.0.1:4311/profiles/work/events", {
                  signal: eventsAbort.signal,
                  headers: {
                    host: "127.0.0.1:4311",
                    authorization: `Bearer ${sessionCred}`,
                    "last-event-id": "1",
                    "x-todo-generation": publicGen,
                    [traceHeaders.trace]: legacyTrace,
                    [traceHeaders.request]: legacyRequest,
                  },
                }),
              ),
            );
            expect(eventsRes.status).toBe(200);
            expect(eventsRes.headers.get(traceHeaders.request)).toBe(
              legacyRequest,
            );
            const eventsReader = eventsRes.body?.getReader();
            expect(eventsReader).toBeDefined();
            if (!eventsReader) return;

            const patchesRes = yield* Effect.promise(() =>
              handle(
                new Request("http://127.0.0.1:4311/profiles/work/patches", {
                  signal: patchesAbort.signal,
                  headers: {
                    host: "127.0.0.1:4311",
                    authorization: `Bearer ${sessionCred}`,
                    [traceHeaders.trace]: patchTrace,
                    [traceHeaders.request]: patchRequest,
                  },
                }),
              ),
            );
            expect(patchesRes.status).toBe(200);
            expect(patchesRes.headers.get(traceHeaders.request)).toBe(
              patchRequest,
            );
            const patchesReader = patchesRes.body?.getReader();
            expect(patchesReader).toBeDefined();
            if (!patchesReader) return;

            // Consume initial ready / bootstrap frames before committing seq=2.
            const readyText = yield* Effect.promise(() =>
              readUntil(eventsReader, (t) => t.includes("event: ready")),
            );
            expect(readyText).toContain("event: ready");
            const bootstrapText = yield* Effect.promise(() =>
              readUntil(patchesReader, (t) => t.includes("event: bootstrap")),
            );
            expect(bootstrapText).toContain("event: bootstrap");

            // 2. Append one committed operation at seq=2 and wake both SSE streams.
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
                occurred_at: "2026-11-24T15:00:01.000Z",
                kind: "ReminderFired",
                task_id: "task-2" as TaskId,
                due_at: "2026-11-24T15:00:01.000Z",
                task_version: 1 as Version,
                title: "Streamed task",
              },
            });
            wake.signal();

            const legacyChunk = yield* Effect.promise(() =>
              readUntil(eventsReader, (t) => t.includes("Streamed task")),
            );
            expect(legacyChunk).toContain("event: operation");

            const patchChunk = yield* Effect.promise(() =>
              readUntil(patchesReader, (t) => t.includes("event: patch")),
            );
            expect(patchChunk).toContain("event: patch");

            eventsAbort.abort();
            patchesAbort.abort();
            feedsController.abort();
            yield* Effect.promise(() => eventsReader.cancel());
            yield* Effect.promise(() => patchesReader.cancel());

            // 3. Interleave a scheduler job pass into the same recorder run.
            const fixedClock: JobClock = {
              now: () => Date.UTC(2026, 10, 24, 15, 0, 2),
              sleep: () => Effect.void,
            };
            job({
              operation: "snapshots",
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
          }),
        ),
      );

      // Verify stream.delivery events recorded for both streams share one commit_receipt!
      const seenEvents = recordedEvents.filter(
        (e) => e.event.stage === "commit_seen",
      );
      const handoffEvents = recordedEvents.filter(
        (e) => e.event.stage === "transport_handoff",
      );
      expect(seenEvents).toHaveLength(2);
      expect(handoffEvents).toHaveLength(2);
      expect(seenEvents.every((e) => e.event.bytes === null)).toBe(true);
      expect(handoffEvents.every((e) => (e.event.bytes ?? 0) > 0)).toBe(true);

      const receipts = new Set(
        recordedEvents.map((e) => e.event.commit_receipt),
      );
      expect(receipts.size).toBe(1);
      expect([...receipts][0]).toMatch(uuidV4Pattern);

      expect(handoffEvents.map((e) => e.joins.trace_id).sort()).toEqual([
        legacyTrace,
        patchTrace,
      ]);
      expect(handoffEvents.map((e) => e.joins.request_id).sort()).toEqual([
        legacyRequest,
        patchRequest,
      ]);

      // Verify SQLite recorder run has zero sequence_gaps and excludes stream.delivery from span summaries!
      const cutoff = baseMs - recordingLimits.retentionMs;
      const runSummary = showRun(db, cutoff, runId, 0);
      expect(runSummary.kind).toBe("show");
      if (runSummary.kind === "show") {
        expect(runSummary.sequence_gaps).toBe(0);
        expect(runSummary.clock_discontinuities).toBe(0);
      }

      const persistedRows = db
        .query<{ name: string; role: ServerProcessRole }, []>(
          "SELECT json_extract(content, '$.name') as name, role FROM events ORDER BY ordinal",
        )
        .all();
      const persistedDelivery = persistedRows.filter(
        (r) => r.name === "stream.delivery",
      );
      expect(persistedDelivery).toHaveLength(4);
      expect(persistedRows.some((r) => r.role === "scheduler")).toBe(true);
      expect(persistedRows.some((r) => r.role === "server")).toBe(true);

      const recent = recentSpans(db, runId, cutoff, 500);
      const summary = windowSummary(db, runId, cutoff);
      const spanRows = persistedRows.filter((r) => r.name === "span.finished");
      expect(recent.total).toBe(spanRows.length);
      const summarizedTotal = summary.tallies.reduce(
        (sum, op) => sum + op.count,
        0,
      );
      expect(summarizedTotal).toBe(spanRows.length);
    } finally {
      db.close();
    }
  });
});
