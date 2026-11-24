import { TodoApi } from "@todo/contract";
import type { ProfileId } from "@todo/domain";
import { Cause, Effect, Exit, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { HttpClientError } from "effect/http/HttpClientError";
import { HttpApiClient } from "effect/http-api";
import { untilAbort } from "./cancellation.ts";
import {
  assertHealthIdentity,
  assertResponseCompatibility,
} from "./compatibility.ts";
import {
  ClientFailure,
  HttpRefusal,
  invalidArgs,
  invalidResponse,
  RequestNotSent,
  serverRequired,
  unknownWriteOutcome,
  withHttpStatus,
} from "./failures.ts";
import {
  observeAsync,
  type RequestObserver,
  type RequestOptions,
  type SpanObserver,
  setTraceHeaders,
  startSpan,
} from "./observation.ts";
import {
  type RequestEvents,
  requestEvents,
  requestOutcome,
} from "./request-events.ts";
import { discardBody, readBody } from "./response-body.ts";

export type HttpHost = (request: Request) => Promise<Response>;

export function isWriteMethod(method: string) {
  return method !== "GET" && method !== "HEAD";
}

function fetchHttp(request: Request, freshConnection: boolean) {
  return fetch(request, {
    credentials: "omit",
    ...(freshConnection && { keepalive: false, protocol: "http1.1" }),
  });
}

export type ClientOptions = {
  readonly baseUrl: string | URL;
  readonly http?: HttpHost;
  readonly observe?: SpanObserver;
  /** Where a request tells its own journey (`request.started`, `request.headers`, `request.finished`, `decode.finished`). */
  readonly observeRequest?: RequestObserver;
};

export type ScopeIdentity<P extends ProfileId | null = ProfileId | null> = {
  readonly credential: string | null;
  readonly profile: P;
};

type RequestLifetime = {
  readonly signal: AbortSignal;
  assertCurrent(): void;
};

export function createHttp({
  baseUrl,
  http,
  observe,
  observeRequest,
}: ClientOptions) {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw invalidArgs("Todo server URL must be an HTTP origin.");
  }
  if (
    (base.protocol !== "http:" && base.protocol !== "https:") ||
    base.username ||
    base.password ||
    base.pathname !== "/" ||
    base.hash ||
    base.search
  )
    throw invalidArgs("Todo server URL must be an HTTP origin.");

  return {
    base,
    observe,
    observeRequest,
    async exchange(
      encoded: Request,
      identity: ScopeIdentity,
      lifetime: RequestLifetime,
      options: RequestOptions,
      onDispatch?: () => void,
      events?: RequestEvents,
    ) {
      lifetime.assertCurrent();
      const request = new Request(encoded, {
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: lifetime.signal,
      });
      const url = new URL(request.url);
      const profileMatch = /^\/profiles\/([^/]+)(\/.*)?$/u.exec(url.pathname);
      const profileSegment = profileMatch?.[1];
      const profileSubpath = profileMatch?.[2];
      const allowedProfileDelete =
        identity.profile === null &&
        identity.credential !== null &&
        request.method.toUpperCase() === "DELETE" &&
        profileSegment !== undefined &&
        profileSubpath === undefined;
      let profileDiffers = false;
      if (profileSegment !== undefined) {
        try {
          profileDiffers =
            decodeURIComponent(profileSegment) !== identity.profile;
        } catch {
          throw invalidArgs(
            "The Todo request targets a different origin or Profile.",
          );
        }
      }
      if (
        url.origin !== base.origin ||
        (profileSegment !== undefined &&
          !allowedProfileDelete &&
          profileDiffers)
      )
        throw invalidArgs(
          "The Todo request targets a different origin or Profile.",
        );
      request.headers.delete("authorization");
      if (identity.credential !== null)
        request.headers.set("authorization", `Bearer ${identity.credential}`);
      setTraceHeaders(request.headers, options.trace);
      const write = isWriteMethod(request.method);
      const response = await observeAsync(
        () => {
          onDispatch?.();
          events?.started(request.method, url.pathname);
          const pending = send(request, write, options.freshConnection);
          // The host can deliver headers after cancellation. Release that body too.
          void pending.then(
            (response) => {
              if (lifetime.signal.aborted) discardBody(response);
            },
            () => {},
          );
          return untilAbort(pending, lifetime.signal);
        },
        startSpan(observe, options.trace, "response_handoff", lifetime.signal),
      );
      events?.headers(response.status);
      try {
        lifetime.assertCurrent();
        if (write && response.status === 421) throw unknownWriteOutcome();
        assertResponseCompatibility(response);
        return response;
      } catch (error) {
        discardBody(response);
        throw withHttpStatus(error, response.status);
      }
    },
  };

  async function send(
    request: Request,
    write: boolean,
    freshConnection: boolean | undefined,
  ) {
    try {
      return await (http
        ? http(request)
        : fetchHttp(request, write || freshConnection === true));
    } catch (error) {
      if (write && !(error instanceof RequestNotSent))
        throw unknownWriteOutcome();
      throw serverRequired();
    }
  }
}

type Http = ReturnType<typeof createHttp>;
export type TodoHttpApi = HttpApiClient.ForApi<typeof TodoApi, ClientFailure>;

export async function runRequest<P extends ProfileId | null, A, E>(
  http: Http,
  identity: ScopeIdentity<P>,
  lifetime: RequestLifetime,
  options: RequestOptions,
  call: (api: TodoHttpApi, profile: P) => Effect.Effect<A, E>,
): Promise<A> {
  const events = requestEvents(http.observeRequest, options.trace);
  const seen: { status?: number } = {};
  try {
    const value = await performRequest(
      http,
      identity,
      lifetime,
      options,
      call,
      events,
      seen,
    );
    events?.finished(requestOutcome({ status: seen.status }));
    return value;
  } catch (error) {
    events?.finished(
      requestOutcome({
        status: seen.status,
        error,
        aborted: lifetime.signal.aborted,
      }),
    );
    throw error;
  }
}

async function performRequest<P extends ProfileId | null, A, E>(
  http: Http,
  identity: ScopeIdentity<P>,
  lifetime: RequestLifetime,
  options: RequestOptions,
  call: (api: TodoHttpApi, profile: P) => Effect.Effect<A, E>,
  events: RequestEvents | undefined,
  seen: { status?: number },
): Promise<A> {
  let attempted = false;
  let pendingWrite = false;
  let status: number | undefined;
  const client = HttpClient.makeWith<never, never, ClientFailure, never>(
    (request) =>
      Effect.flatMap(request, (encoded) =>
        Effect.tryPromise({
          try: async () => {
            const web = await Effect.runPromise(
              HttpClientRequest.toWeb(encoded, { signal: lifetime.signal }),
            );
            const { origin, pathname } = new URL(web.url);
            if (encoded.url !== `${origin}${pathname}`)
              throw invalidArgs(
                "The Todo request path changed during encoding.",
              );
            const write = isWriteMethod(web.method);
            const response = await http.exchange(
              web,
              identity,
              lifetime,
              options,
              () => {
                if (attempted)
                  throw invalidArgs("Run one Todo HTTP call per request.");
                attempted = true;
                pendingWrite = write;
              },
              events,
            );
            status = response.status;
            seen.status = status;
            let body: Uint8Array<ArrayBuffer> | null = null;
            if (response.body !== null) {
              try {
                body = await observeAsync(
                  () => readBody(response, lifetime.signal),
                  startSpan(
                    http.observe,
                    options.trace,
                    "body_completion",
                    lifetime.signal,
                  ),
                );
              } catch {
                throw write
                  ? unknownWriteOutcome()
                  : invalidResponse("The Todo response body was interrupted.");
              }
            }
            pendingWrite = false;
            lifetime.assertCurrent();
            if (
              encoded.method === "GET" &&
              new URL(web.url).pathname === "/health" &&
              status === 200
            ) {
              let health: unknown;
              try {
                health = JSON.parse(
                  new TextDecoder().decode(body ?? undefined),
                );
              } catch {
                throw invalidResponse("The Todo health response is malformed.");
              }
              assertHealthIdentity(health);
            }
            return HttpClientResponse.fromWeb(
              encoded,
              new Response(body, {
                status,
                statusText: response.statusText,
                headers: response.headers,
              }),
            );
          },
          catch: (error) =>
            error instanceof ClientFailure
              ? error
              : invalidArgs("The Todo request could not be encoded."),
        }),
      ),
    (request) => Effect.succeed(request),
  );
  lifetime.assertCurrent();
  const api = Effect.runSync(
    HttpApiClient.makeWith(TodoApi, {
      baseUrl: http.base.origin,
      httpClient: client,
      transformResponse: (decoded) =>
        Effect.suspend(() => {
          const finish = startSpan(http.observe, options.trace, "decode");
          const decodeDone = events?.decoding();
          return Effect.onExit(decoded, (exit) =>
            Effect.sync(() => {
              finish(Exit.isSuccess(exit) ? "completed" : "failed");
              decodeDone?.(Exit.isSuccess(exit));
            }),
          );
        }),
    }),
  );
  const result = await Effect.runPromiseExit(call(api, identity.profile), {
    signal: lifetime.signal,
  });
  try {
    lifetime.assertCurrent();
  } catch (error) {
    if (
      pendingWrite &&
      error instanceof ClientFailure &&
      error.code === "cancelled"
    )
      throw unknownWriteOutcome();
    throw error;
  }
  if (Exit.isSuccess(result)) {
    return result.value;
  }
  const cause = Cause.findErrorOption(result.cause);
  if (cause._tag === "Some" && cause.value instanceof ClientFailure)
    throw cause.value;
  if (!attempted) throw invalidArgs("The Todo request could not be encoded.");
  if (cause._tag === "Some") {
    if (status === undefined)
      throw invalidResponse("The Todo request did not complete.");
    if (
      cause.value instanceof Schema.SchemaError ||
      cause.value instanceof HttpClientError
    )
      throw invalidResponse(
        `The Todo response did not match the contract (HTTP ${status}).`,
      );
    throw new HttpRefusal(status, cause.value);
  }
  throw invalidResponse("The Todo request did not complete.");
}
