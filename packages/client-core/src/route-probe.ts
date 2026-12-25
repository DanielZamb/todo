import { CONTRACT_MAJOR_HEADER, Health, TodoApi } from "@todo/contract";
import { Schema } from "effect";
import { assertHealthIdentity, assertMajor } from "./compatibility.ts";
import { ClientFailure } from "./failures.ts";
import type { RemoteRoute } from "./remote-address.ts";
import { discardBody, OversizedBody, readBody } from "./response-body.ts";

/** A health answer has a few hundred bytes. Anything can answer at an address, and must not fill the memory. */
const healthLimits = { maxBytes: 64 * 1024 };
const healthPath = TodoApi.groups.system.endpoints.health.path;

export type RouteFailureCode =
  | "timeout"
  | "unreachable"
  | "tls"
  | "gateway"
  | "host_not_allowed"
  | "not_todo"
  | "incompatible_contract"
  | "different_server"
  | "unconfirmed";

/** Its text is ours alone: a transport's own message never reaches a caller, a log or a screen. */
export type RouteFailure = {
  readonly code: RouteFailureCode;
  readonly message: string;
};

/** Sends one request over one route. A later kind of route adds what it needs, such as a header, here. */
export type RouteTransport = (
  request: Request,
  route: RemoteRoute,
) => Promise<Response>;

export type ProbeResult =
  | {
      readonly state: "reachable";
      readonly latency_ms: number;
      readonly health: Health;
    }
  | { readonly state: "failed"; readonly failure: RouteFailure };

// Each is raised before any byte of a request leaves: the connection never opened.
const neverConnected = new Set([
  "ECONNREFUSED",
  "ConnectionRefused",
  "FailedToOpenSocket",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ERR_NAME_NOT_RESOLVED",
]);
// Each is raised by the handshake, which a request waits for.
const refusedCertificate =
  /^(?:DEPTH_ZERO_|SELF_SIGNED_|CERT_|UNABLE_TO_|ERR_TLS_CERT|ERR_CERT_|HOSTNAME_MISMATCH)/u;

function errorCode(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error))
    return "";
  return typeof error.code === "string" ? error.code : "";
}

/** Whether this failure proves that the host never received the request. */
export function neverSent(error: unknown) {
  const code = errorCode(error);
  if (neverConnected.has(code) || refusedCertificate.test(code)) return true;
  // The same code can also end an open connection, so only a failed connect counts.
  return (
    /^E(?:HOSTUNREACH|NETUNREACH|HOSTDOWN|NETDOWN|TIMEDOUT|ADDRNOTAVAIL)$/u.test(
      code,
    ) &&
    typeof error === "object" &&
    error !== null &&
    "syscall" in error &&
    error.syscall === "connect"
  );
}

export function connectionFailure(error: unknown): RouteFailure {
  const code = errorCode(error);
  if (refusedCertificate.test(code))
    return {
      code: "tls",
      message: "The HTTPS certificate of this address was not accepted.",
    };
  if (code === "UnexpectedRedirect")
    return {
      code: "not_todo",
      message: "This address redirects elsewhere, so it is not a Todo server.",
    };
  if (code === "ENOTFOUND" || code === "EAI_AGAIN")
    return {
      code: "unreachable",
      message: "The host name did not resolve on this network.",
    };
  return { code: "unreachable", message: "Could not connect." };
}

export const noAnswer = (waited: number): RouteFailure => ({
  code: "timeout",
  message: `No answer within ${Math.round(waited)} ms.`,
});

/** A proxy answering for a host that did not: it has no contract major, because Todo always sends one. */
export const fromGateway = (response: Response) =>
  (response.status === 502 ||
    response.status === 503 ||
    response.status === 504) &&
  !response.headers.has(CONTRACT_MAJOR_HEADER);

export const gatewayFailure = (status: number): RouteFailure => ({
  code: "gateway",
  message: `The proxy answered HTTP ${status}. Check that todo-server is running on the host.`,
});

const readRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ code: Schema.String })),
);
const readHealth = Schema.decodeUnknownOption(Health);

const notHealth: RouteFailure = {
  code: "not_todo",
  message: "Something answered, but it is not a Todo server.",
};

async function readProbe(
  response: Response,
  route: RemoteRoute,
  signal: AbortSignal,
): Promise<Health | RouteFailure> {
  const { status } = response;
  const notTodo: RouteFailure = {
    code: "not_todo",
    message: `Something answered HTTP ${status}, but it is not a Todo server.`,
  };
  if (fromGateway(response)) {
    discardBody(response);
    return gatewayFailure(status);
  }
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (
    (status !== 200 && status !== 403) ||
    !type.startsWith("application/json")
  ) {
    discardBody(response);
    return notTodo;
  }
  const text = new TextDecoder().decode(
    (await readBody(response, signal, healthLimits)) ?? undefined,
  );
  if (status === 403) {
    const refusal = readRefusal(text);
    return refusal._tag === "Some" && refusal.value.code === "forbidden_host"
      ? {
          code: "host_not_allowed",
          message: `The server refuses the host name ${new URL(route.url).hostname}. Add it to TODO_ALLOWED_HOSTS on the host and restart todo-server.`,
        }
      : notTodo;
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return notTodo;
  }
  if (
    typeof body !== "object" ||
    body === null ||
    !("service" in body) ||
    body.service !== "todo-server"
  )
    return notTodo;
  try {
    assertMajor(response.headers.get(CONTRACT_MAJOR_HEADER));
    assertHealthIdentity(body);
  } catch (error) {
    if (
      error instanceof ClientFailure &&
      error.code === "incompatible_contract"
    )
      return { code: "incompatible_contract", message: error.message };
    return notTodo;
  }
  const health = readHealth(body);
  return health._tag === "Some" ? health.value : notTodo;
}

/** Asks one route who is there. It carries no credential, so any address may be asked. */
export async function probeRoute(
  route: RemoteRoute,
  transport: RouteTransport,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<ProbeResult> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) cancel();
  else signal.addEventListener("abort", cancel, { once: true });
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<ProbeResult>((resolve) => {
    const late = () => {
      resolve({
        state: "failed",
        failure: noAnswer(performance.now() - started),
      });
      cancel();
    };
    timer = setTimeout(late, timeoutMs);
    controller.signal.addEventListener("abort", late, { once: true });
  });
  const asked = (async (): Promise<ProbeResult> => {
    try {
      const response = await transport(
        new Request(`${route.url}${healthPath}`, {
          headers: { Accept: "application/json" },
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          signal: controller.signal,
        }),
        route,
      );
      const read = await readProbe(response, route, controller.signal);
      return "service" in read
        ? {
            state: "reachable",
            latency_ms: Math.max(0, performance.now() - started),
            health: read,
          }
        : { state: "failed", failure: read };
    } catch (error) {
      return {
        state: "failed",
        failure:
          error instanceof OversizedBody ? notHealth : connectionFailure(error),
      };
    }
  })();
  try {
    return await Promise.race([asked, expired]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}
