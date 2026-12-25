import { randomUUID } from "node:crypto";
import {
  answerSeconds,
  CONTRACT_MAJOR,
  CONTRACT_MAJOR_HEADER,
} from "@todo/contract";
import type { ProvisioningEndpoint } from "@todo/contract/provisioning";
import { traceHeaders } from "@todo/profiler";
import {
  createAuthority,
  FeedWake,
  openStore,
  readDiagnosticSample,
} from "@todo/store";
import { Effect } from "effect";
import type { serverConfig } from "./config.ts";
import { credentialCleanup } from "./credential-cleanup.ts";
import { dailySnapshots } from "./daily-snapshots.ts";
import {
  DiagnosticsCollector,
  earliestWake,
  profilerSource,
  recorderTrouble,
  recordRequest,
} from "./diagnostics/index.ts";
import { replayCoverage } from "./feed/coverage.ts";
import { createCursorCodec } from "./feed/cursor.ts";
import { StreamDeliveryTracker } from "./feed/delivery.ts";
import { loadCursorKey } from "./feed/key.ts";
import { viewClock } from "./feed/view-clock.ts";
import { loadHostId } from "./host-id.ts";
import { webHandler } from "./http/router.ts";
import { currentRequestId, httpSpans, traceRequest } from "./http/tracing.ts";
import type { initializeEngine } from "./initialize-engine.ts";
import { openProvisioning } from "./provisioning/runtime.ts";
import { initializeRecording } from "./recording.ts";
import { reminders } from "./reminders.ts";

const walByteLimit = 64 * 1024 * 1024;
const nativeBodyBackstop = 29 * 1024 * 1024;

/**
 * Listens for SIGTERM and SIGINT from the moment it is called and remembers the
 * first one. It is called before the endpoint is published and the ready line is
 * written: a client sends SIGTERM as soon as it has read either, and with no
 * listener yet the default action ends the process by the signal (exit code null)
 * instead of stopping it cleanly. The first signal removes both listeners, so a
 * second one during a slow shutdown ends the process at once.
 */
function listenForStop() {
  const requested = Promise.withResolvers<void>();
  function release() {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
  function stop() {
    release();
    requested.resolve();
  }
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  return { requested: requested.promise, release };
}

export function serveTodo(
  entry: URL,
  build: string,
  initialized: ReturnType<typeof initializeEngine>,
  config: ReturnType<typeof serverConfig>,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      let recorder:
        | NonNullable<ReturnType<typeof initializeRecording>>["recorder"]
        | undefined;
      const spans = httpSpans((sample, joins, role) => {
        void recorder?.observe(sample, joins, role);
      });
      // What Diagnostics keeps between requests: the rings, the open streams, the
      // credentials' last use and the throughput. Memory, gone with the process.
      const collector = new DiagnosticsCollector();
      const store = yield* openStore({
        path: config.database,
        walByteLimit,
        observe: spans.observeStorage,
        credentialUsed: collector.credentialUsed,
      });
      const codec = yield* Effect.try(() =>
        createCursorCodec(loadCursorKey(store.databasePath)),
      );
      const hostId = yield* Effect.try(() => loadHostId(store.databasePath));
      const recording = config.recordingEnabled
        ? yield* Effect.acquireRelease(
            Effect.sync(() =>
              initializeRecording(
                entry,
                build,
                initialized,
                store.databasePath,
              ),
            ),
            (recording) =>
              Effect.promise(async () => {
                await recording?.recorder.close();
              }),
          )
        : null;
      recorder = recording?.recorder;
      const streamDelivery = new StreamDeliveryTracker((event, joins) => {
        void recorder?.observeEvent(event, joins, "server");
      });
      const daily = dailySnapshots(store, spans.observe);
      yield* Effect.forkScoped(daily.follow(daily.tick()));
      const cleanup = credentialCleanup(store, spans.observe);
      yield* Effect.forkScoped(cleanup.follow(cleanup.tick()));
      // The streams and the reminder job share one wake, so a pass that wrote
      // reaches an open stream at once.
      const wake = new FeedWake();
      const due = reminders(store, spans.observe, undefined, wake.signal);
      yield* Effect.forkScoped(due.follow(due.tick()));
      // The throughput of the Operation log, once a second. A plain timer, not a
      // job: it writes no job Span and a failed sample is only a missing reading.
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const sample = () => {
            try {
              const point = readDiagnosticSample(store);
              collector.sample(point.seq, point.generation);
            } catch {
              // The sampler is an observer; the next second tries again.
            }
          };
          sample();
          const timer = setInterval(sample, 1000);
          timer.unref();
          return timer;
        }),
        (timer) => Effect.sync(() => clearInterval(timer)),
      );
      const authority = createAuthority(store, {
        observe: spans.observe,
        onCredentialIssued: cleanup.wake,
      });
      const feeds = new AbortController();
      const handle = yield* webHandler({
        authority,
        store,
        spans,
        build,
        hostId,
        allowedHosts: config.allowedHosts,
        feeds: {
          signal: feeds.signal,
          wake,
          clients: collector.clients,
          delivery: streamDelivery,
          patch: {
            codec,
            coverage: replayCoverage(spans.observe),
            clock: viewClock,
            observe: spans.observe,
          },
        },
        diagnostics: {
          collector,
          nextWakeAt: () =>
            earliestWake([
              daily.nextWakeAt(),
              cleanup.nextWakeAt(),
              due.nextWakeAt(),
            ]),
          profiler: profilerSource(recorder, authority.ownerPermit),
          recorderTrouble: () =>
            recorderTrouble(recorder?.status(), config.recordingEnabled),
        },
        profilerRecorder: recorder,
      });
      const endpoint = Promise.withResolvers<
        ProvisioningEndpoint | undefined
      >();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => endpoint.resolve(undefined)),
      );
      yield* openProvisioning(
        store,
        undefined,
        () => endpoint.promise,
        () => daily.tick(),
      );

      const active = new Set<Promise<Response>>();
      const server = yield* Effect.acquireRelease(
        Effect.try({
          try: () =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: config.port,
              development: false,
              maxRequestBodySize: nativeBodyBackstop,
              fetch(request, listener) {
                const started = performance.now();
                // Bun closes a request after 10 s without a byte. The client waits longer than that.
                listener.timeout(
                  request,
                  answerSeconds(request.method, new URL(request.url).pathname) +
                    5,
                );
                const reply = traceRequest(request, () =>
                  handle(request).then(
                    (response) => {
                      if (
                        response.headers.get("content-type") ===
                        "text/event-stream"
                      )
                        listener.timeout(request, 0);
                      recordRequest(
                        collector,
                        request,
                        started,
                        response.status,
                      );
                      return response;
                    },
                    () => {
                      recordRequest(collector, request, started, 500);
                      return new Response(null, {
                        status: 500,
                        headers: {
                          [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
                          [traceHeaders.request]:
                            currentRequestId() ?? randomUUID(),
                        },
                      });
                    },
                  ),
                );
                active.add(reply);
                const remove = () => {
                  active.delete(reply);
                };
                void reply.then(remove, remove);
                return reply;
              },
              error() {
                return new Response(null, {
                  status: 500,
                  headers: {
                    [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
                    [traceHeaders.request]: randomUUID(),
                  },
                });
              },
            }),
          catch: (cause) => cause,
        }),
        (listener) =>
          Effect.promise(async () => {
            feeds.abort();
            await listener.stop(true);
            await Promise.allSettled(active);
          }),
      );
      const port = server.port;
      if (port === undefined || port === 0)
        return yield* Effect.fail(
          new Error("HTTP did not bind a loopback port"),
        );
      // Before anything announces readiness (the endpoint, then the ready line),
      // never after it: see listenForStop.
      const stop = yield* Effect.acquireRelease(
        Effect.sync(listenForStop),
        ({ release }) => Effect.sync(release),
      );
      endpoint.resolve({
        kind: "endpoint",
        port,
        build,
        contract_major: CONTRACT_MAJOR,
      });
      process.stdout.write(
        `${JSON.stringify({
          name: "todo-server",
          build,
          state: "ready",
          engine: initialized.engine,
          port,
        })}\n`,
      );
      if (config.recordingEnabled) {
        if (!recording)
          process.stderr.write("todo-server: recording unavailable\n");
        else if (recording.startup) {
          void recording.startup.then((receipt) => {
            if (receipt.kind !== "stored")
              process.stderr.write("todo-server: recording unavailable\n");
          });
        }
      }
      yield* Effect.promise(() => stop.requested);
    }),
  );
}
