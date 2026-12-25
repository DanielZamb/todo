import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { afterEach } from "@effect/vitest";
import { createClient } from "@todo/client-core";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import type {
  DesktopBridge,
  DesktopEndpoint,
  HttpExchange,
  HttpRequest,
  RemoteHostsStatus,
} from "../desktop/bridge.ts";
import type { DesktopTransport } from "../desktop/endpoint.ts";
import { createDesktopHttpHost } from "../desktop/http-host.ts";
import { installBridge } from "../desktop/ipc.ts";
import {
  type DesktopHosts,
  desktopHosts,
  type RemoteHostStorage,
} from "../desktop/remote-hosts.ts";

export const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

export function scratch() {
  const directory = createScratchDirectory("m10-electron-");
  cleanups.push(directory.remove);
  return directory.path;
}

type Seen = { readonly route: number; readonly line: string };

/** One Todo server under several loopback addresses. Each can be taken away and given back. */
export async function server(
  count = 2,
  /** Answers a request in place of the server, when it returns true. */
  instead?: (
    route: number,
    request: IncomingMessage,
    response: ServerResponse,
  ) => boolean,
) {
  const seen: Seen[] = [];
  const answer = (route: number) => {
    return (request: IncomingMessage, response: ServerResponse) => {
      const { method, url, headers } = request;
      if (url !== "/health")
        seen.push({
          route,
          line: `${method} ${url} ${headers.authorization ?? "-"}`,
        });
      if (instead?.(route, request, response)) return;
      const body =
        url === "/health"
          ? {
              service: "todo-server",
              contract: "0",
              build: "a".repeat(40),
              contract_major: 1,
            }
          : [];
      const text = JSON.stringify(body);
      request.resume();
      request.once("end", () =>
        response
          .writeHead(200, {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(text),
            "x-todo-contract-major": "1",
          })
          .end(text),
      );
    };
  };
  const listen = (route: number, port: number) =>
    new Promise<Server>((resolve) => {
      const listener = createServer(answer(route));
      listener.listen(port, "127.0.0.1", () => resolve(listener));
    });
  const listeners: Array<Server | undefined> = [];
  const ports: number[] = [];
  for (let route = 1; route <= count; route++) {
    const listener = await listen(route, 0);
    const address = listener.address();
    if (address === null || typeof address === "string") throw new Error();
    listeners.push(listener);
    ports.push(address.port);
  }
  const down = (route: number) => {
    const listener = listeners[route - 1];
    listeners[route - 1] = undefined;
    return new Promise<void>((resolve) => {
      if (!listener) return resolve();
      listener.close(() => resolve());
      listener.closeAllConnections();
    });
  };
  cleanups.push(async () => {
    for (let route = 1; route <= count; route++) await down(route);
  });
  return {
    seen,
    routes: ports.map((port) => `http://127.0.0.1:${port}`),
    down,
    up: async (route: number) => {
      listeners[route - 1] = await listen(route, ports[route - 1] ?? 0);
    },
  };
}

export function localTransport() {
  const calls: string[] = [];
  const endpoint: DesktopEndpoint = {
    origin: "http://127.0.0.1:4311",
    pin: "local-pin",
  };
  const transport: DesktopTransport = {
    current: () => endpoint,
    http: {
      open: async () => ({ kind: "refused" }),
      read: async () => null,
      cancel: () => {},
      close: () => {
        calls.push("close");
      },
    },
    discover: async () => endpoint,
    initialize: async ({ profile }) => {
      calls.push("initialize");
      return { ok: true, profileName: profile, ownerInitialized: true };
    },
    resetPassphrase: async () => {
      calls.push("reset");
      return { ok: true, sessionsRevoked: 0 };
    },
  };
  return { calls, transport };
}

export const timings = {
  directTimeoutMs: 300,
  graceMs: 50,
  readFreshMs: 0,
  writeFreshMs: 0,
  watchMs: 40,
  stallMs: 40,
  retryMs: 5,
};

export function hostsOver(
  storage: RemoteHostStorage,
  options: Partial<Parameters<typeof desktopHosts>[0]> = {},
) {
  const local = localTransport();
  const forgotten: string[] = [];
  const hosts = desktopHosts({
    local: local.transport,
    storage,
    timings,
    forget: (key) => forgotten.push(key),
    ...options,
  });
  cleanups.push(hosts.close);
  return { hosts, local, forgotten };
}

export const active = (status: RemoteHostsStatus) =>
  status.remotes
    .find(({ name }) => name === status.selected)
    ?.routes.find((route) => route.active)?.position;

/** The renderer's own HTTP host over the main process's pipe, without Electron between them. */
export function windowClient(hosts: DesktopHosts, endpoint: DesktopEndpoint) {
  const { http } = hosts.transport;
  const bridge = {
    http: {
      open: (request: HttpRequest) => http.open(request),
      read: (exchange: HttpExchange) => http.read(exchange),
      cancel: async (exchange: HttpExchange) => http.cancel(exchange),
    },
  } as unknown as DesktopBridge;
  const client = createClient({
    baseUrl: endpoint.origin,
    http: createDesktopHttpHost(bridge, endpoint),
  });
  return client.setScope({ credential: "tok_window", profile: null });
}

/** The bridge of one window, with a credential store per host in place of the files. */
export function appWindow(
  hosts: DesktopHosts,
  {
    transport = hosts.transport,
    native,
  }: {
    readonly transport?: DesktopTransport;
    readonly native?: unknown;
  } = {},
) {
  const saved = new Map<string | null, string>();
  const sent: string[] = [];
  const handlers = new Map<
    string,
    (event: unknown, value?: unknown) => Promise<unknown>
  >();
  const contents = {
    id: 1,
    ipc: {
      handle: (channel: string, handler: never) =>
        handlers.set(channel, handler),
    },
    on: () => {},
    once: () => {},
    isDestroyed: () => false,
    mainFrame: { url: "file:///app/index.html" },
    send: (channel: string) => sent.push(channel),
    setWindowOpenHandler: () => {},
    session: {
      webRequest: { onBeforeRequest: () => {}, onHeadersReceived: () => {} },
      on: () => {},
      setPermissionCheckHandler: () => {},
      setPermissionRequestHandler: () => {},
    },
  };
  installBridge({
    contents,
    policy: { entryPage: () => true, allowRequest: () => false },
    transport,
    hosts,
    credentials: {
      read: () => saved.get(hosts.key()) ?? null,
      store: (value: string) => void saved.set(hosts.key(), value),
      clear: () => void saved.delete(hosts.key()),
    },
    copyText: () => {},
    setCompact: () => {},
    observe: () => {},
    ...(native !== undefined && { native }),
  } as unknown as Parameters<typeof installBridge>[0]);
  return {
    saved,
    sent,
    call: async (channel: string, value?: unknown) =>
      handlers.get(channel)?.(
        { sender: contents, senderFrame: contents.mainFrame },
        value,
      ),
  };
}
