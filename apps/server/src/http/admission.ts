import { exitStatus, TodoApi } from "@todo/contract";
import { recordingLimits } from "@todo/profiler";
import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { OpenApi } from "effect/http-api";
import { allowsHost, requestHost } from "../allowed-hosts.ts";
import { boundedBody, maxRequestBodyBytes } from "./body.ts";

const httpMethods = ["get", "post", "patch", "delete"] as const;
const queryRoutes = Object.entries(OpenApi.fromApi(TodoApi).paths).flatMap(
  ([path, methods]) =>
    httpMethods.flatMap((method) => {
      const operation = methods[method];
      return operation
        ? [
            {
              method: method.toUpperCase(),
              path: new RegExp(
                `^${path.replace(/\{[^}]+\}/gu, "[^/]+")}$`,
                "u",
              ),
              query: new Set(
                operation.parameters
                  .filter((parameter) => parameter.in === "query")
                  .map((parameter) => parameter.name),
              ),
            },
          ]
        : [];
    }),
);

const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
const proxyHeaders = [
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
] as const;

export function hasDirectLoopback(
  headers: HttpServerRequest.HttpServerRequest["headers"],
) {
  return (
    loopbackHosts.has(requestHost(headers.host)) &&
    proxyHeaders.every((header) => headers[header] === undefined)
  );
}

/**
 * A forwarder on the host, such as `netsh portproxy`, copies bytes: a caller from the LAN who writes `Host: localhost`
 * arrives on the same loopback socket as a program on this computer, and nothing in the request tells them apart. So a
 * server that others may reach has no profiler at all.
 */
export const profilerIsOff = (allowedHosts: ReadonlySet<string>) =>
  allowedHosts.size > 0;
export const profilerOffMessage =
  "The profiler is off while TODO_ALLOWED_HOSTS is set: through a port forwarder, another computer looks like a loopback caller. Restart todo-server without TODO_ALLOWED_HOSTS to use the profiler.";

function requestPathname(request: HttpServerRequest.HttpServerRequest) {
  return new URL(request.url, "http://127.0.0.1").pathname;
}

function isProfilerRoute(pathname: string) {
  return (
    pathname === "/diagnostics/profiler" ||
    pathname.startsWith("/diagnostics/profiler/")
  );
}

function refusal(
  status: 400 | 403 | 415,
  code: string,
  message: string,
  exit = true,
  extra: { readonly _tag?: string } = {},
) {
  return HttpServerResponse.jsonUnsafe(
    {
      ...extra,
      ...(exit ? exitStatus(status === 403 ? 3 : 2) : {}),
      generated_at: new Date().toISOString(),
      code,
      message,
    },
    { status },
  );
}

function requestRefusal(
  request: HttpServerRequest.HttpServerRequest,
  allowedHosts: ReadonlySet<string>,
) {
  const { headers } = request;
  const profiler = isProfilerRoute(requestPathname(request));
  if (profiler && profilerIsOff(allowedHosts))
    // The client reads the message of a refusal by its tag.
    return refusal(403, "profiler_disabled", profilerOffMessage, true, {
      _tag: "Forbidden",
    });
  const host = requestHost(headers.host);
  if (!loopbackHosts.has(host) && (profiler || !allowsHost(allowedHosts, host)))
    return refusal(
      403,
      "forbidden_host",
      profiler
        ? "Profiler routes require a direct loopback Host"
        : "Host is not allowed",
    );
  if (profiler && !hasDirectLoopback(headers))
    return refusal(
      403,
      "forbidden_proxy",
      "Profiler routes refuse proxied requests",
    );
  const fetchSite = headers["sec-fetch-site"];
  if (
    headers.origin !== undefined ||
    (fetchSite !== undefined && fetchSite !== "none")
  )
    return refusal(403, "forbidden_origin", "Browser requests are refused");
  const hasBody =
    headers["transfer-encoding"] !== undefined ||
    Number(headers["content-length"] ?? 0) > 0;
  const mediaType = headers["content-type"]
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (hasBody && mediaType !== "application/json")
    return refusal(
      415,
      "unsupported_media_type",
      "Request bodies must be application/json",
    );
}

function queryRefusal(request: HttpServerRequest.HttpServerRequest) {
  const url = new URL(request.url, "http://127.0.0.1");
  const route = queryRoutes.find(
    ({ method, path }) => method === request.method && path.test(url.pathname),
  );
  const query = url.searchParams;
  const invalid = ["ready", "blocked"].find(
    (name) =>
      query.has(name) &&
      (query.getAll(name).length !== 1 || query.get(name) !== "true"),
  );
  if (invalid)
    return refusal(
      400,
      "invalid_args",
      `${invalid} accepts true only. Use --blocked or --status for another set of Tasks.`,
      false,
    );
  const unknown = [...new Set(query.keys())].filter(
    (name) => !route?.query.has(name),
  );
  if (unknown.length)
    return refusal(
      400,
      "invalid_query",
      `Unknown query parameter${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}`,
    );
  if (
    route?.query.has("tag") &&
    query.getAll("tag").some((value) => value.trim() === "")
  )
    return refusal(
      400,
      "invalid_args",
      "tag needs a name; leave the parameter out to match every Tag.",
    );
}

export const admitRequest =
  (allowedHosts: ReadonlySet<string>) =>
  <E, R>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const refused = requestRefusal(request, allowedHosts);
      if (refused) return refused;
      const pathname = requestPathname(request);
      const bodyLimit =
        request.method === "POST" &&
        (pathname === "/diagnostics/profiler/ingest" ||
          pathname === "/diagnostics/profiler/ingest/")
          ? recordingLimits.batchBytes
          : maxRequestBodyBytes;
      const declaredLength = request.headers["content-length"];
      if (
        declaredLength !== undefined &&
        /^[0-9]+$/u.test(declaredLength) &&
        Number(declaredLength) > bodyLimit
      )
        return HttpServerResponse.empty({ status: 413 });
      const source = request.source;
      const body = source instanceof Request ? source.body : null;
      if (source instanceof Request && body) {
        const content = yield* Effect.tryPromise(() =>
          boundedBody(body, bodyLimit),
        );
        if (content === null) return HttpServerResponse.empty({ status: 413 });
        const admitted = HttpServerRequest.fromWeb(
          new Request(source.url, {
            method: source.method,
            headers: source.headers,
            signal: source.signal,
            body: content,
          }),
        );
        const rejected = queryRefusal(request);
        if (rejected) return rejected;
        return yield* Effect.provideService(
          handler,
          HttpServerRequest.HttpServerRequest,
          admitted,
        );
      }
      return queryRefusal(request) ?? (yield* handler);
    });
