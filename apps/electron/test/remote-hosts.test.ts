import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { ClientFailure, createClient } from "@todo/client-core";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import {
  channels,
  type DesktopBridge,
  type DesktopEndpoint,
  type DesktopShellActionResult,
  type HttpExchange,
  type HttpRequest,
  type RemoteHostsStatus,
} from "../desktop/bridge.ts";
import type { DesktopTransport } from "../desktop/endpoint.ts";
import { createDesktopHttpHost } from "../desktop/http-host.ts";
import { installBridge } from "../desktop/ipc.ts";
import { validateRemoteHostsChange } from "../desktop/ipc-remote.ts";
import {
  type DesktopHosts,
  desktopHosts,
  type RemoteHostStorage,
  remoteHostFile,
  shellForHost,
} from "../desktop/remote-hosts.ts";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function scratch() {
  const directory = createScratchDirectory("m10-electron-");
  cleanups.push(directory.remove);
  return directory.path;
}

type Seen = { readonly route: number; readonly line: string };

/** One Todo server under several loopback addresses. Each can be taken away and given back. */
async function server(count = 2) {
  const seen: Seen[] = [];
  const answer = (route: number) => {
    return (request: IncomingMessage, response: ServerResponse) => {
      const { method, url, headers } = request;
      if (url !== "/health")
        seen.push({
          route,
          line: `${method} ${url} ${headers.authorization ?? "-"}`,
        });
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

function localTransport() {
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

const timings = {
  directTimeoutMs: 300,
  graceMs: 50,
  readFreshMs: 0,
  writeFreshMs: 0,
  watchMs: 40,
  stallMs: 40,
  retryMs: 5,
};

function hostsOver(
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

const active = (status: RemoteHostsStatus) =>
  status.remotes
    .find(({ name }) => name === status.selected)
    ?.routes.find((route) => route.active)?.position;

/** The renderer's own HTTP host over the main process's pipe, without Electron between them. */
function windowClient(hosts: DesktopHosts, endpoint: DesktopEndpoint) {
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

describe("the desktop's remote hosts", () => {
  it("keeps the list in a private file and uses the chosen host after a restart", async () => {
    const { routes } = await server();
    const path = join(scratch(), "remotes.json");
    const { hosts, local, forgotten } = hostsOver(remoteHostFile(path));
    expect(hosts.status()).toEqual({ selected: null, remotes: [] });
    expect(existsSync(path)).toBe(false);

    expect(hosts.change({ kind: "add", name: "Desk", routes })).toMatchObject({
      ok: true,
      status: { selected: null, remotes: [{ name: "Desk" }] },
    });
    expect(isPrivate(path)).toBe(true);
    // A folder left by an earlier host of this name would hand its credential to this one.
    expect(forgotten).toEqual(["desk"]);
    expect(hosts.key()).toBeNull();
    expect(hosts.transport.current()?.pin).toBe("local-pin");

    let selections = 0;
    hosts.subscribeSelection(() => selections++);
    hosts.change({ kind: "select", name: "desk" });
    hosts.change({ kind: "select", name: "Desk" });
    expect(selections).toBe(1);
    expect(local.calls).toEqual(["close"]);
    expect(hosts.key()).toBe("desk");
    const endpoint = await hosts.transport.discover(
      new AbortController().signal,
    );
    expect(endpoint.pin).not.toBe("local-pin");
    expect(active(hosts.status())).toBe(1);

    const restarted = hostsOver(remoteHostFile(path)).hosts;
    expect(restarted.name()).toBe("Desk");
    // Naming a database on this computer wins over the stored choice, and does not change it.
    const named = hostsOver(remoteHostFile(path), { useStored: false }).hosts;
    expect(named.key()).toBeNull();
    expect(readFileSync(path, "utf8")).toContain('"selected": "Desk"');

    hosts.change({ kind: "remove", name: "desk" });
    expect(hosts.status()).toEqual({ selected: null, remotes: [] });
    expect(selections).toBe(2);
    expect(forgotten).toEqual(["desk", "desk"]);
  });

  it("moves requests between routes while a window keeps its endpoint", async () => {
    const remote = await server();
    const { hosts } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    hosts.change({ kind: "add", name: "desk", routes: remote.routes });
    hosts.change({ kind: "select", name: "desk" });
    const statuses: Array<number | undefined> = [];
    hosts.subscribe((status) => statuses.push(active(status)));
    const endpoint = await hosts.transport.discover(
      new AbortController().signal,
    );
    const scope = windowClient(hosts, endpoint);
    const profiles = () =>
      scope.request((api) => api.reads.profiles({ query: {} }));

    expect(await profiles()).toEqual([]);
    await remote.down(1);
    expect(await profiles()).toEqual([]);
    await remote.up(1);
    expect(active(await hosts.check())).toBe(1);
    expect(await profiles()).toEqual([]);
    expect(remote.seen).toEqual(
      [1, 2, 1].map((route) => ({
        route,
        line: "GET /profiles Bearer tok_window",
      })),
    );
    expect(statuses).toContain(2);
    expect(hosts.transport.current()).toBe(endpoint);

    // A new order takes effect at once, for the same window.
    hosts.change({
      kind: "routes",
      name: "desk",
      routes: remote.routes.toReversed(),
    });
    expect(await profiles()).toEqual([]);
    expect(remote.seen.at(-1)?.route).toBe(2);
    expect(hosts.transport.current()).toBe(endpoint);
  });

  it("says that a change was not sent when no route answers", async () => {
    const remote = await server();
    const { hosts } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    hosts.change({ kind: "add", name: "desk", routes: remote.routes });
    hosts.change({ kind: "select", name: "desk" });
    const endpoint = await hosts.transport.discover(
      new AbortController().signal,
    );
    const scope = windowClient(hosts, endpoint);
    await remote.down(1);
    await remote.down(2);
    const failure = await scope
      .request((api) => api.credentials.signOut())
      .catch((error: unknown) => error);
    // `write_outcome_unknown` would send the user looking for a change that never left.
    expect(failure).toBeInstanceOf(ClientFailure);
    expect(failure).toMatchObject({ code: "server_required" });
    expect(remote.seen).toEqual([]);
  });

  it("refuses what only the host itself can do", async () => {
    const remote = await server(1);
    const { hosts, local } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    hosts.change({ kind: "add", name: "desk", routes: remote.routes });
    hosts.change({ kind: "select", name: "desk" });
    const { signal } = new AbortController();
    const { transport } = hosts;
    for (const result of [
      await transport.initialize({ profile: "work" }, signal),
      await transport.resetPassphrase(
        { accountPassword: "account", newPassphrase: "a new passphrase" },
        signal,
      ),
    ])
      expect(result).toMatchObject({
        ok: false,
        message: expect.stringContaining("desk"),
      });
    hosts.change({ kind: "select", name: null });
    await transport.initialize({ profile: "work" }, signal);
    expect(local.calls).toEqual(["close", "initialize"]);

    const opened: string[] = [];
    const done = async (): Promise<DesktopShellActionResult> => {
      opened.push("opened");
      return { ok: true };
    };
    let name: string | undefined = "desk";
    const shell = shellForHost(
      { openAttachment: done, revealAttachment: done, revealSnapshot: done },
      () => name,
    );
    // The same path on this computer can be another file, or a program.
    const file = { kind: "file", path: "/tmp/report.pdf" } as const;
    for (const result of [
      await shell.openAttachment(file),
      await shell.revealAttachment(file),
      await shell.revealSnapshot({ id: "0" }),
    ])
      expect(result).toMatchObject({ ok: false, code: "unavailable" });
    expect(opened).toEqual([]);
    await shell.openAttachment({ kind: "link", url: "https://example.com" });
    name = undefined;
    await shell.openAttachment(file);
    expect(opened).toHaveLength(2);
  });

  it("explains a refused change and never overwrites a damaged list", async () => {
    const path = join(scratch(), "remotes.json");
    const { hosts } = hostsOver(remoteHostFile(path));
    for (const [routes, message] of [
      [["ftp://192.168.1.20"], "http"],
      [["https://me:hunter2@desk.example-tailnet.ts.net"], "credential"],
      [["http://todo.example.com"], "https"],
      [[], "at least one route"],
    ] as const) {
      const result = hosts.change({ kind: "add", name: "desk", routes });
      expect(result.ok).toBe(false);
      const text = result.ok ? "" : result.message.toLowerCase();
      expect(text).toContain(message);
      expect(text).not.toContain("hunter2");
    }
    expect(existsSync(path)).toBe(false);

    writeFileSync(path, "{ not a list");
    const damaged = hostsOver(remoteHostFile(path)).hosts;
    expect(damaged.key()).toBeNull();
    expect(damaged.status().problem).toContain("damaged");
    expect(
      damaged.change({
        kind: "add",
        name: "desk",
        routes: ["http://192.168.1.20:4311"],
      }),
    ).toMatchObject({ ok: false, message: expect.stringContaining("damaged") });
    expect(readFileSync(path, "utf8")).toBe("{ not a list");
  });

  it("checks what a window asks for before the list sees it", () => {
    for (const value of [
      null,
      "select",
      { kind: "select" },
      { kind: "remove", name: null },
      { kind: "add", name: "desk" },
      { kind: "add", name: "desk", routes: [1] },
      { kind: "add", name: "desk", routes: ["x".repeat(3000)] },
      { kind: "routes", name: 1, routes: [] },
      { kind: "other", name: "desk" },
    ])
      expect(validateRemoteHostsChange(value)).toMatchObject({ ok: false });
    expect(
      validateRemoteHostsChange({ kind: "select", name: null, more: true }),
    ).toEqual({ ok: true, change: { kind: "select", name: null } });
  });
});

describe("a window after the app chose another host", () => {
  it("stores no credential or draft of the old host for the new one", async () => {
    const remote = await server(1);
    const folder = scratch();
    mkdirSync(folder, { recursive: true });
    const { hosts } = hostsOver(remoteHostFile(join(folder, "remotes.json")));
    hosts.change({ kind: "add", name: "desk", routes: remote.routes });
    const saved = new Map<string | null, string>();
    const handlers = new Map<
      string,
      (event: unknown, value?: unknown) => Promise<unknown>
    >();
    const sent: string[] = [];
    const url = "file:///app/index.html";
    const contents = {
      id: 1,
      ipc: {
        handle: (channel: string, handler: never) =>
          handlers.set(channel, handler),
      },
      on: () => {},
      once: () => {},
      isDestroyed: () => false,
      mainFrame: { url },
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
      transport: hosts.transport,
      hosts,
      credentials: {
        read: () => saved.get(hosts.key()) ?? null,
        store: (value: string) => void saved.set(hosts.key(), value),
        clear: () => void saved.delete(hosts.key()),
      },
      copyText: () => {},
      setCompact: () => {},
      observe: () => {},
    } as unknown as Parameters<typeof installBridge>[0]);
    const call = (channel: string, value?: unknown) =>
      handlers.get(channel)?.(
        { sender: contents, senderFrame: contents.mainFrame },
        value,
      );

    await call(channels.endpoint);
    await call(channels.storeCredential, "ses_local");
    await call(channels.remoteChange, { kind: "select", name: "desk" });
    expect(sent).toContain(channels.remoteSelectionChanged);
    // Both were on their way when the choice was made.
    await call(channels.storeCredential, "ses_late");
    await call(channels.clearCredential);
    expect([...saved]).toEqual([[null, "ses_local"]]);
    expect(await call(channels.readCredential)).toBeNull();

    await call(channels.endpoint);
    await call(channels.storeCredential, "ses_remote");
    expect([...saved]).toEqual([
      [null, "ses_local"],
      ["desk", "ses_remote"],
    ]);
  });
});
