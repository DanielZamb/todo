import {
  CONTRACT_ID,
  CONTRACT_MAJOR,
  Health,
  TodoApi,
  withContractMajor,
} from "@todo/contract";
import document from "@todo/contract/openapi.json" with { type: "text" };
import type { Authority, Store } from "@todo/store";
import { Effect, Layer, Schema } from "effect";
import {
  HttpEffect,
  HttpRouter,
  HttpServer,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import {
  authorityHttpHandlers,
  authorityHttpMiddleware,
} from "../auth/handlers.ts";
import { DiagnosticsCollector } from "../diagnostics/index.ts";
import { routeLabel } from "../diagnostics/routes.ts";
import { type FeedRoutes, feedRoutes } from "../feed/routes.ts";
import { admitRequest } from "./admission.ts";
import { attachmentHandlers } from "./attachments.ts";
import { bulkWriteHandlers } from "./bulk-writes.ts";
import { catalogHandler } from "./catalog-read.ts";
import { dependencyWriteHandlers } from "./dependency-writes.ts";
import {
  authRejectionsHandler,
  type DiagnosticsSources,
  diagnosticsHandler,
} from "./diagnostics.ts";
import { planningReadHandlers } from "./planning-reads.ts";
import { profileDeleteHandler } from "./profile-delete.ts";
import { profileListHandler } from "./profile-list.ts";
import { type ProfilerRecorderSource, profilerHandlers } from "./profiler.ts";
import { purgeHandler } from "./purge.ts";
import { quickAddHandler } from "./quick-add.ts";
import { snapshotHandlers } from "./snapshots.ts";
import { graphHandler } from "./task-graph.ts";
import { taskLookupHandler } from "./task-lookup.ts";
import {
  historyHandler,
  historyWithActorsHandler,
  taskReadHandlers,
} from "./task-reads.ts";
import { taskWriteHandlers } from "./task-writes.ts";
import { type HttpSpans, traceRequest, withRequestId } from "./tracing.ts";
import { transferHandlers } from "./transfer.ts";
import { validationHistory } from "./validation.ts";

export function todoRoutes({
  authority,
  store,
  spans,
  build,
  hostId,
  feeds,
  diagnostics,
  profilerRecorder,
  allowedHosts = new Set(),
}: {
  readonly authority: Authority;
  readonly store: Store;
  readonly spans: HttpSpans;
  readonly build: string;
  /** What `/health` names this server's database; left out when absent. */
  readonly hostId?: string;
  readonly feeds: FeedRoutes;
  /** What Diagnostics reads beside the store; a fresh collector and no wake when absent. */
  readonly diagnostics?: DiagnosticsSources;
  /** Persistent worker-backed recorder used by `/diagnostics/profiler/*` when started. */
  readonly profilerRecorder?: ProfilerRecorderSource | undefined;
  /** The other hosts that may reach this server. With any, the profiler is off. */
  readonly allowedHosts?: ReadonlySet<string>;
}) {
  const system = HttpApiBuilder.group(TodoApi, "system", (handlers) =>
    handlers.handle("health", () =>
      Effect.succeed({
        service: "todo-server",
        contract: CONTRACT_ID,
        build,
        contract_major: CONTRACT_MAJOR,
        ...(hostId !== undefined && { host_id: hostId }),
      } satisfies Health).pipe(spans.encode(Health)),
    ),
  );
  const tasks = HttpApiBuilder.group(TodoApi, "tasks", (handlers) =>
    handlers.handleAll({
      ...taskReadHandlers(authority, spans),
      ...taskWriteHandlers({
        authority,
        store,
        spans,
        wake: feeds.wake.signal,
      }),
      ...transferHandlers({ authority, store, spans, wake: feeds.wake.signal }),
      purge: purgeHandler({ authority, store, spans, wake: feeds.wake.signal }),
      ...dependencyWriteHandlers({
        authority,
        store,
        spans,
        wake: feeds.wake.signal,
      }),
      ...attachmentHandlers({
        authority,
        store,
        spans,
        wake: feeds.wake.signal,
      }),
      ...bulkWriteHandlers({ authority, spans, wake: feeds.wake.signal }),
      graph: graphHandler(authority, spans),
    }),
  );
  const reads = HttpApiBuilder.group(TodoApi, "reads", (handlers) =>
    handlers.handleAll({
      history: historyHandler(authority, spans),
      historyWithActors: historyWithActorsHandler(authority, spans),
      profiles: profileListHandler(authority, spans),
      lookup: taskLookupHandler(authority, spans),
      deleteProfile: profileDeleteHandler({
        authority,
        spans,
        wake: feeds.wake.signal,
      }),
      ...planningReadHandlers(authority, spans),
      catalog: catalogHandler(authority, spans),
      quickAdd: quickAddHandler(authority, spans),
    }),
  );
  const snapshots = HttpApiBuilder.group(TodoApi, "snapshots", (handlers) =>
    handlers.handleAll(
      snapshotHandlers({ authority, spans, wake: feeds.wake.signal }),
    ),
  );
  const sources = diagnostics ?? {
    collector: new DiagnosticsCollector(),
    nextWakeAt: () => null,
  };
  const diagnosticsGroup = HttpApiBuilder.group(
    TodoApi,
    "diagnostics",
    (handlers) =>
      handlers.handleAll({
        read: diagnosticsHandler({ authority, store, spans, build, sources }),
        authRejections: authRejectionsHandler(authority, spans),
      }),
  );
  const profilerGroup = HttpApiBuilder.group(TodoApi, "profiler", (handlers) =>
    handlers.handleAll(
      profilerHandlers({
        authority,
        spans,
        recorder: profilerRecorder,
        allowedHosts,
      }),
    ),
  );
  const api = HttpApiBuilder.layer(TodoApi).pipe(
    Layer.provide([
      authorityHttpHandlers(authority, spans),
      system,
      tasks,
      reads,
      snapshots,
      diagnosticsGroup,
      profilerGroup,
      ...feedRoutes(authority, feeds),
    ]),
    Layer.provide(authorityHttpMiddleware),
    Layer.provide(validationHistory(authority, store)),
    Layer.provide(HttpServer.layerServices),
  );
  const publication = HttpRouter.add(
    "GET",
    "/openapi.json",
    HttpServerResponse.text(Schema.decodeUnknownSync(Schema.String)(document), {
      contentType: "application/json",
    }),
  );
  return Layer.merge(api, publication);
}

function entryOutcome(status: number, aborted: boolean) {
  if (aborted || status === 499) return "cancelled" as const;
  if (status === 409) return "conflicted" as const;
  if (status >= 500) return "failed" as const;
  if (status >= 400) return "refused" as const;
  return "completed" as const;
}

export function webHandler(
  options: Parameters<typeof todoRoutes>[0] & {
    readonly allowedHosts: ReadonlySet<string>;
  },
) {
  return Effect.gen(function* () {
    const context = yield* Layer.build(
      todoRoutes(options).pipe(Layer.provideMerge(HttpRouter.layer)),
    );
    const router = yield* HttpRouter.HttpRouter.pipe(
      Effect.provideContext(context),
    );
    const run = router
      .asHttpEffect()
      .pipe(options.spans.handler, admitRequest(options.allowedHosts));
    const inner = HttpEffect.toWebHandler(run, (effect) =>
      withContractMajor(withRequestId(options.spans.withTiming(effect))),
    );
    const visited = new Set<string>();
    const routeKey = (request: Request) => {
      const pathname = new URL(request.url, "http://127.0.0.1").pathname;
      if (
        request.method.toUpperCase() === "GET" &&
        pathname === "/openapi.json"
      )
        return "GET /openapi.json";
      return routeLabel(request.method, pathname);
    };
    return (request: Request) =>
      traceRequest(request, async () => {
        const started = performance.now();
        const key = routeKey(request);
        const first_use = !visited.has(key);
        visited.add(key);
        try {
          const response = await inner(request);
          options.spans.observe({
            stage: "entry",
            start_ms: started,
            duration_ms: Math.max(0, performance.now() - started),
            outcome: entryOutcome(response.status, request.signal.aborted),
            metadata: { first_use },
          });
          return response;
        } catch (error) {
          options.spans.observe({
            stage: "entry",
            start_ms: started,
            duration_ms: Math.max(0, performance.now() - started),
            outcome: request.signal.aborted ? "cancelled" : "failed",
            metadata: { first_use },
          });
          throw error;
        }
      });
  });
}
