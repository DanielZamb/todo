import { answerSeconds, TodoApi } from "@todo/contract";
import type { ProfileId } from "@todo/domain";
import { Cause, Context, Effect, Exit, Result, Schema } from "effect";
import {
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";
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
import { BufferedHttpClientResponse } from "./http-response.ts";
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
import {
  attachRequestBytes,
  discardBody,
  exactUint8Array,
  ordinaryBody,
  readBody,
  takeRequestBytes,
  takeResponseBytes,
} from "./response-body.ts";

export type HttpHost = (request: Request) => Promise<Response>;

export function isWriteMethod(method: string) {
  return method !== "GET" && method !== "HEAD";
}

const parsePath = /^\/profiles\/[^/]+\/quick-add\/parse$/u;

/** Whether the request can change anything. Quick add's Parse is a POST that only reads. */
export const isWriteRequest = (method: string, pathname: string) =>
  isWriteMethod(method) && !parsePath.test(pathname);

/** How much longer an answer may take to begin because of what must arrive first, at half a megabit per second. */
export const uploadMs = (bytes: number) => Math.ceil(bytes / 64);

export function fetchHttp(
  request: Request,
  freshConnection: boolean,
  signal = request.signal,
) {
  return fetch(request, {
    credentials: "omit",
    signal,
    // HTTP_PROXY would get the credential in clear text, for the LAN and even for this computer.
    ...(request.url.startsWith("http:") && { proxy: false }),
    ...(freshConnection && { keepalive: false, protocol: "http1.1" }),
  });
}

/**
 * Sends a request and gives up when its answer does not begin in time. The time grows with what is uploaded and for
 * the few requests that work on the whole database.
 */
export async function answeredInTime(
  { method, url, signal }: Pick<Request, "method" | "url" | "signal">,
  bytes: number,
  send: (signal: AbortSignal) => Promise<Response>,
): Promise<Response> {
  const ms = answerSeconds(method, new URL(url).pathname) * 1000;
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ms + uploadMs(bytes));
  const either = AbortSignal.any([signal, limit.signal]);
  try {
    return await untilAbort(send(either), either);
  } catch (error) {
    if (!limit.signal.aborted || signal.aborted) throw error;
    const late = serverRequired(
      `The Todo server did not answer within ${Math.round((ms + uploadMs(bytes)) / 1000)} s.`,
    );
    // A write that ran out of time may have been done all the same.
    throw isWriteRequest(method, new URL(url).pathname)
      ? late
      : new RequestNotSent(late.message, late);
  } finally {
    clearTimeout(timer);
  }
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

  let cachedApi: TodoHttpApi | undefined;

  return {
    base,
    observe,
    observeRequest,
    getApi,
    exchange: exchangeImpl,
  };

  function getApi(): TodoHttpApi {
    if (cachedApi) return cachedApi;
    const httpClient = HttpClient.makeWith<never, never, ClientFailure, never>(
      (request) =>
        Effect.flatMap(request, (encoded) =>
          RequestExecutionRef.use((execution) => {
            if (!execution) {
              return Effect.fail(
                invalidArgs("Run Todo API calls inside a request scope."),
              );
            }
            return executeEncodedRequest(encoded, execution);
          }),
        ),
      (request) => Effect.succeed(request),
    );
    cachedApi = Effect.runSync(
      HttpApiClient.makeWith(TodoApi, {
        baseUrl: base.origin,
        httpClient,
        transformResponse: (decoded) =>
          RequestExecutionRef.use((execution) => {
            if (!execution) return decoded;
            const finish = startSpan(
              observe,
              execution.options.trace,
              "decode",
            );
            const decodeDone = execution.events?.decoding();
            return Effect.onExit(decoded, (exit) =>
              Effect.sync(() => {
                finish(Exit.isSuccess(exit) ? "completed" : "failed");
                decodeDone?.(Exit.isSuccess(exit));
              }),
            );
          }),
      }),
    );
    return cachedApi;
  }

  function executeEncodedRequest(
    encoded: HttpClientRequest.HttpClientRequest,
    execution: RequestExecution,
  ): Effect.Effect<HttpClientResponse.HttpClientResponse, ClientFailure> {
    return Effect.tryPromise({
      try: async () => {
        const { lifetime, identity, options, events, seen } = execution;
        const fastWeb = toWebRequestFast(encoded, lifetime.signal);
        const web =
          fastWeb ??
          (await Effect.runPromise(
            HttpClientRequest.toWeb(encoded, { signal: lifetime.signal }),
          ));
        const { origin, pathname } = new URL(web.url);
        if (encoded.url !== `${origin}${pathname}`)
          throw invalidArgs("The Todo request path changed during encoding.");
        const write = isWriteRequest(web.method, pathname);
        const response = await exchangeImpl(
          web,
          identity,
          lifetime,
          options,
          () => {
            if (execution.attempted)
              throw invalidArgs("Run one Todo HTTP call per request.");
            execution.attempted = true;
            execution.pendingWrite = write;
            execution.sent.write = write;
          },
          events,
        );
        const status = response.status;
        execution.status = status;
        seen.status = status;
        // A refusal is an outcome, whatever happens to the scope afterwards.
        if (status >= 400 && status < 500) execution.sent.write = false;
        const attached = takeResponseBytes(response);
        let body: Uint8Array<ArrayBuffer> | null = null;
        if (attached !== undefined) {
          startSpan(
            observe,
            options.trace,
            "body_completion",
            lifetime.signal,
          )("completed");
          body = attached;
        } else if (response.body !== null) {
          try {
            body = await observeAsync(
              () => readBody(response, lifetime.signal, ordinaryBody),
              startSpan(
                observe,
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
        execution.pendingWrite = false;
        lifetime.assertCurrent();
        if (
          encoded.method === "GET" &&
          pathname === "/health" &&
          status === 200
        ) {
          let health: unknown;
          try {
            health = JSON.parse(utf8Decoder.decode(body ?? undefined));
          } catch {
            throw invalidResponse("The Todo health response is malformed.");
          }
          assertHealthIdentity(health);
        }
        return new BufferedHttpClientResponse(encoded, response, body);
      },
      catch: (error) =>
        error instanceof ClientFailure
          ? error
          : invalidArgs("The Todo request could not be encoded."),
    });
  }

  async function exchangeImpl(
    encoded: Request,
    identity: ScopeIdentity,
    lifetime: RequestLifetime,
    options: RequestOptions,
    onDispatch?: () => void,
    events?: RequestEvents,
  ) {
    lifetime.assertCurrent();
    const attachedBytes = takeRequestBytes(encoded);
    const request =
      attachedBytes !== undefined
        ? new Request(encoded.url, {
            method: encoded.method,
            headers: new Headers(encoded.headers),
            body: attachedBytes,
            redirect: "error",
            credentials: "omit",
            cache: "no-store",
            signal: lifetime.signal,
          })
        : new Request(encoded, {
            redirect: "error",
            credentials: "omit",
            cache: "no-store",
            signal: lifetime.signal,
          });
    if (attachedBytes !== undefined) attachRequestBytes(request, attachedBytes);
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
      (profileSegment !== undefined && !allowedProfileDelete && profileDiffers)
    )
      throw invalidArgs(
        "The Todo request targets a different origin or Profile.",
      );
    request.headers.delete("authorization");
    if (identity.credential !== null)
      request.headers.set("authorization", `Bearer ${identity.credential}`);
    setTraceHeaders(request.headers, options.trace);
    const write = isWriteRequest(request.method, url.pathname);
    const response = await observeAsync(
      () => {
        onDispatch?.();
        events?.started(request.method, url.pathname);
        const pending = send(
          request,
          write,
          options.freshConnection,
          attachedBytes?.byteLength ?? 0,
        );
        // The host can deliver headers after cancellation. Release that body too.
        void pending.then(
          (res) => {
            if (lifetime.signal.aborted) discardBody(res);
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
  }

  async function send(
    request: Request,
    write: boolean,
    freshConnection: boolean | undefined,
    bytes: number,
  ) {
    try {
      return await (http
        ? http(request)
        : answeredInTime(request, bytes, (signal) =>
            fetchHttp(
              request,
              isWriteMethod(request.method) || freshConnection === true,
              signal,
            ),
          ));
    } catch (error) {
      if (write && !(error instanceof RequestNotSent))
        throw unknownWriteOutcome();
      throw error instanceof RequestNotSent && error.failure
        ? error.failure
        : serverRequired();
    }
  }
}

const utf8Decoder = new TextDecoder();

function toWebRequestFast(
  encoded: HttpClientRequest.HttpClientRequest,
  signal: AbortSignal,
): Request | undefined {
  const body = encoded.body;
  if (
    body._tag !== "Empty" &&
    body._tag !== "Uint8Array" &&
    body._tag !== "Raw"
  ) {
    return undefined;
  }
  const res = HttpClientRequest.toWebResult(encoded, { signal });
  if (Result.isFailure(res)) {
    throw invalidArgs("The Todo request could not be encoded.");
  }
  const web = res.success;
  if (
    body._tag === "Uint8Array" &&
    encoded.method !== "GET" &&
    encoded.method !== "HEAD"
  ) {
    attachRequestBytes(web, exactUint8Array(body.body));
  }
  return web;
}

/** Whether a write went out that the host did not refuse. Its sender can then no longer say that nothing happened. */
export type SentWrite = { write: boolean };

type RequestExecution = {
  readonly identity: ScopeIdentity;
  readonly lifetime: RequestLifetime;
  readonly options: RequestOptions;
  readonly events: RequestEvents | undefined;
  readonly seen: { status?: number };
  readonly sent: SentWrite;
  attempted: boolean;
  pendingWrite: boolean;
  status: number | undefined;
};

const RequestExecutionRef = Context.Reference<RequestExecution | undefined>(
  "todo/client-core/RequestExecution",
  { defaultValue: () => undefined },
);

type Http = ReturnType<typeof createHttp>;
export type TodoHttpApi = HttpApiClient.ForApi<typeof TodoApi, ClientFailure>;

export async function runRequest<P extends ProfileId | null, A, E>(
  http: Http,
  identity: ScopeIdentity<P>,
  lifetime: RequestLifetime,
  options: RequestOptions,
  call: (api: TodoHttpApi, profile: P) => Effect.Effect<A, E>,
  sent: SentWrite,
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
      sent,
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
  sent: SentWrite,
): Promise<A> {
  lifetime.assertCurrent();
  const execution: RequestExecution = {
    identity,
    lifetime,
    options,
    events,
    seen,
    sent,
    attempted: false,
    pendingWrite: false,
    status: undefined,
  };
  const api = http.getApi();
  const result = await Effect.runPromiseExit(
    Effect.provideService(
      call(api, identity.profile),
      RequestExecutionRef,
      execution,
    ),
    { signal: lifetime.signal },
  );
  try {
    lifetime.assertCurrent();
  } catch (error) {
    if (
      execution.pendingWrite &&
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
  if (!execution.attempted)
    throw invalidArgs("The Todo request could not be encoded.");
  if (cause._tag === "Some") {
    if (execution.status === undefined)
      throw invalidResponse("The Todo request did not complete.");
    if (
      cause.value instanceof Schema.SchemaError ||
      cause.value instanceof HttpClientError
    )
      throw invalidResponse(
        `The Todo response did not match the contract (HTTP ${execution.status}).`,
      );
    throw new HttpRefusal(execution.status, cause.value);
  }
  throw invalidResponse("The Todo request did not complete.");
}
