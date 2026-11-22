import { CONTRACT_MAJOR, CONTRACT_MAJOR_HEADER } from "@todo/contract";
import type { ProvisioningEndpoint } from "@todo/contract/provisioning";
import { createAuthority, FeedWake, openStore } from "@todo/store";
import { Effect } from "effect";
import type { serverConfig } from "./config.ts";
import { credentialCleanup } from "./credential-cleanup.ts";
import { dailySnapshots } from "./daily-snapshots.ts";
import { replayCoverage } from "./feed/coverage.ts";
import { createCursorCodec } from "./feed/cursor.ts";
import { loadCursorKey } from "./feed/key.ts";
import { viewClock } from "./feed/view-clock.ts";
import { webHandler } from "./http/router.ts";
import { httpSpans, traceRequest } from "./http/tracing.ts";
import type { initializeEngine } from "./initialize-engine.ts";
import { openProvisioning } from "./provisioning/runtime.ts";
import { initializeRecording } from "./recording.ts";

const walByteLimit = 64 * 1024 * 1024;
const nativeBodyBackstop = 29 * 1024 * 1024;

function waitForStop() {
  return Effect.callback<void>((resume) => {
    function removeListeners() {
      process.off("SIGTERM", stop);
      process.off("SIGINT", stop);
    }
    function stop() {
      removeListeners();
      resume(Effect.void);
    }
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    return Effect.sync(removeListeners);
  });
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
      const spans = httpSpans((sample, joins) => {
        void recorder?.observe(sample, joins);
      });
      const store = yield* openStore({
        path: config.database,
        walByteLimit,
        observe: spans.observeStorage,
      });
      const codec = yield* Effect.try(() =>
        createCursorCodec(loadCursorKey(store.databasePath)),
      );
      const recording = yield* Effect.acquireRelease(
        Effect.sync(() =>
          initializeRecording(entry, build, initialized, store.databasePath),
        ),
        (recording) =>
          Effect.promise(async () => {
            await recording?.recorder.close();
          }),
      );
      recorder = recording?.recorder;
      const daily = dailySnapshots(store, spans.observe);
      yield* Effect.forkScoped(daily.follow(daily.tick()));
      const cleanup = credentialCleanup(store, spans.observe);
      yield* Effect.forkScoped(cleanup.follow(cleanup.tick()));
      const feeds = new AbortController();
      const handle = yield* webHandler({
        authority: createAuthority(store, { observe: spans.observe }),
        store,
        spans,
        build,
        allowedHosts: config.allowedHosts,
        feeds: {
          signal: feeds.signal,
          wake: new FeedWake(),
          patch: {
            codec,
            coverage: replayCoverage(spans.observe),
            clock: viewClock,
            observe: spans.observe,
          },
        },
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
                const reply = traceRequest(request, () => handle(request)).then(
                  (response) => {
                    if (
                      response.headers.get("content-type") ===
                      "text/event-stream"
                    )
                      listener.timeout(request, 0);
                    return response;
                  },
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
                  headers: { [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR) },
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
      if (!recording)
        process.stderr.write("todo-server: recording unavailable\n");
      else if (recording.startup) {
        void recording.startup.then((receipt) => {
          if (receipt.kind !== "stored")
            process.stderr.write("todo-server: recording unavailable\n");
        });
      }
      yield* waitForStop();
    }),
  );
}
