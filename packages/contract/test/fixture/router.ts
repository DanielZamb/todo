import { readFileSync } from "node:fs";
import {
  OperationEvent,
  ReadyEvent,
  ReloadEvent,
  TodoApi,
  withContractMajor,
} from "@todo/contract";
import { Context, Effect, Layer, Schema, Stream } from "effect";
import {
  HttpEffect,
  HttpRouter,
  HttpServer,
  HttpServerResponse,
} from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";
import { committed } from "./data.ts";
import { fixtureHandlers } from "./handlers.ts";

export function makeFixture(
  fingerprint?: string,
  documentBytes: Uint8Array = readFileSync(
    new URL("../../openapi.json", import.meta.url),
  ),
) {
  const registered: string[] = [];
  const recordingRouter = Layer.effect(HttpRouter.HttpRouter)(
    Effect.map(HttpRouter.make, (router) => ({
      ...router,
      addAll: (routes) =>
        router.addAll(routes).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              for (const { method, path } of routes)
                registered.push(
                  `${method} ${path.replace(/:([^/]+)/g, "{$1}")}`,
                );
            }),
          ),
        ),
      add: (method, path, handler, options) =>
        router.add(method, path, handler, options).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              registered.push(`${method} ${path}`);
            }),
          ),
        ),
    })),
  );
  const publishedDocument = HttpRouter.use((router) =>
    router.add(
      "GET",
      "/openapi.json",
      HttpServerResponse.uint8Array(documentBytes, {
        contentType: "application/json",
      }),
    ),
  );
  const routes = Layer.merge(
    HttpApiBuilder.layer(TodoApi).pipe(
      Layer.provide(fixtureHandlers(fingerprint)),
      Layer.provide(HttpServer.layerServices),
    ),
    publishedDocument,
  ).pipe(Layer.provideMerge(recordingRouter));
  return {
    ...HttpEffect.toWebHandlerLayerWith(routes, {
      toHandler: (context) =>
        Effect.succeed(
          Context.get(context, HttpRouter.HttpRouter).asHttpEffect(),
        ),
      middleware: withContractMajor,
    }),
    registered,
  };
}

const streamApi = HttpApi.make("stream-fixture").add(
  HttpApiGroup.make("fixture").add(
    HttpApiEndpoint.get("open", "/events", {
      success: HttpApiSchema.WithHeaders(
        HttpApiSchema.StreamSse({
          events: Schema.Union([ReadyEvent, OperationEvent, ReloadEvent]),
        }),
        { "cache-control": Schema.Literal("no-store") },
      ),
    }),
  ),
);

export function makeStreamFixture() {
  const operation = Schema.decodeUnknownSync(OperationEvent)({
    event: "operation",
    id: "2",
    data: JSON.stringify(committed),
  });
  const routes = HttpApiBuilder.layer(streamApi).pipe(
    Layer.provide(
      HttpApiBuilder.group(streamApi, "fixture", (handlers) =>
        handlers.handle("open", () =>
          Effect.succeed(
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: Stream.make({ event: "ready", data: null }, operation, {
                event: "reload",
                data: { generation: "fixture-generation", seq: 2 },
              }),
            }),
          ),
        ),
      ),
    ),
    Layer.provide(HttpServer.layerServices),
  );
  return HttpRouter.toWebHandler(routes, {
    middleware: withContractMajor,
    disableLogger: true,
  });
}
