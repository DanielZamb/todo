import { ProvisioningEndpoint } from "@todo/contract/provisioning";
import { untilAbort } from "./cancellation.ts";
import { createClient } from "./client.ts";
import { assertBuild, assertMajor } from "./compatibility.ts";
import {
  ClientFailure,
  invalidResponse,
  runtimeFailure,
  serverRequired,
} from "./failures.ts";
import {
  type LocalClientOptions,
  type localSocket,
  SocketUnavailable,
} from "./local-socket.ts";
import type { RequestOptions } from "./observation.ts";

export type StartServer = (signal: AbortSignal) => Promise<{
  readonly exited: Promise<ClientFailure>;
}>;

export type ConnectOptions = RequestOptions & {
  readonly start?: StartServer;
};

const startupTimeoutMs = 5_000;
const retryIntervalMs = 25;

export function localDiscovery(
  request: ReturnType<typeof localSocket>,
  { http, observe, observeRequest }: LocalClientOptions,
) {
  async function discover(options: RequestOptions = {}) {
    const endpoint = await request(
      { kind: "endpoint" },
      ProvisioningEndpoint,
      options,
    );
    assertMajor(endpoint.contract_major);
    assertBuild(endpoint.build);
    if (endpoint.port === 4310 || endpoint.port === 14310)
      throw invalidResponse("The Todo endpoint reported a reserved port.");
    return endpoint;
  }

  async function readHealth(
    endpoint: ProvisioningEndpoint,
    options: RequestOptions,
  ) {
    const client = createClient({
      baseUrl: `http://127.0.0.1:${endpoint.port}`,
      ...(http && { http }),
      ...(observe && { observe }),
      ...(observeRequest && { observeRequest }),
    });
    const publicScope = client.setScope({ credential: null, profile: null });
    const health = await publicScope.request(
      (api) => api.system.health(),
      options,
    );
    if (health.build !== endpoint.build)
      throw invalidResponse(
        `Todo server build mismatch: endpoint reports ${endpoint.build}, /health reports ${health.build}.`,
      );
    return { endpoint, health, client };
  }

  async function waitForEndpoint(
    options: RequestOptions & { readonly signal: AbortSignal },
  ) {
    for (;;) {
      options.signal.throwIfAborted();
      try {
        return await discover(options);
      } catch (error) {
        if (!(error instanceof SocketUnavailable)) throw error;
      }
      await untilAbort(
        new Promise<void>((resolve) => setTimeout(resolve, retryIntervalMs)),
        options.signal,
      );
    }
  }

  async function connect({ start, signal, ...options }: ConnectOptions = {}) {
    const readiness = new AbortController();
    const timeout = setTimeout(
      () =>
        readiness.abort(
          serverRequired("Timed out waiting for the Todo server."),
        ),
      startupTimeoutMs,
    );
    const cancelled = () =>
      readiness.abort(
        runtimeFailure("cancelled", "The Todo request was cancelled."),
      );
    if (signal?.aborted) cancelled();
    else signal?.addEventListener("abort", cancelled, { once: true });
    const attempt = { ...options, signal: readiness.signal };
    let ready = false;
    try {
      let result: Awaited<ReturnType<typeof readHealth>>;
      try {
        result = await readHealth(await discover(attempt), attempt);
      } catch (error) {
        if (!(error instanceof SocketUnavailable) || !start) throw error;
        let running: Awaited<ReturnType<StartServer>>;
        try {
          running = await untilAbort(start(readiness.signal), readiness.signal);
        } catch (error) {
          if (error instanceof ClientFailure) throw error;
          throw serverRequired("Could not start the Todo server.");
        }
        const childExit = running.exited.then((failure) => {
          throw failure;
        });
        const connected = waitForEndpoint(attempt).then((endpoint) =>
          readHealth(endpoint, attempt),
        );
        result = await untilAbort(
          Promise.race([connected, childExit]),
          readiness.signal,
        );
      }
      readiness.signal.throwIfAborted();
      ready = true;
      return result;
    } catch (error) {
      readiness.signal.throwIfAborted();
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancelled);
      if (!ready) readiness.abort();
    }
  }
  return { discover, connect };
}
