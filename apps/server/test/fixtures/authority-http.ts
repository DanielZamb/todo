import assert from "node:assert/strict";
import { TodoApi, withContractMajor } from "@todo/contract";
import type { Authority } from "@todo/store";
import { Effect, Layer } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServer,
} from "effect/http";
import { HttpApi, HttpApiBuilder, HttpApiClient } from "effect/http-api";
import { authorityHttpHandlers } from "../../src/auth/handlers.ts";

const api = HttpApi.make(TodoApi.identifier).add(
  TodoApi.groups.signIn,
  TodoApi.groups.credentials,
);

export async function useAuthHttp<A>(
  authority: Authority,
  use: (origin: string) => Promise<A>,
) {
  const routes = HttpApiBuilder.layer(api).pipe(
    Layer.provide(authorityHttpHandlers(authority)),
    Layer.provide(HttpServer.layerServices),
  );
  const handler = HttpRouter.toWebHandler(routes, {
    middleware: withContractMajor,
    disableLogger: true,
  });
  const listener = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => handler.handler(request),
  });
  process.stdout.write(JSON.stringify({ port: listener.port }) + "\n");
  try {
    return await use(`http://127.0.0.1:${listener.port}`);
  } finally {
    await listener.stop(true);
    await handler.dispose();
  }
}

export function clientFor(origin: string, credential?: string) {
  return Effect.runPromise(
    HttpApiClient.make(TodoApi, {
      baseUrl: origin,
      ...(credential
        ? {
            transformClient: HttpClient.mapRequest(
              HttpClientRequest.setHeader(
                "authorization",
                `Bearer ${credential}`,
              ),
            ),
          }
        : {}),
    }).pipe(Effect.provide(FetchHttpClient.layer)),
  );
}

export async function response(
  origin: string,
  path: string,
  status: number,
  init?: RequestInit,
) {
  const result = await fetch(origin + path, init);
  assert.equal(result.status, status);
  assert.equal(result.headers.get("X-Todo-Contract-Major"), "1");
  return result;
}

export const post = (body: unknown, credential?: string): RequestInit => ({
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
  },
  body: JSON.stringify(body),
});

export const exitAuth = {
  exit_code: 3,
  exit_meaning: "not found or auth missing",
};
