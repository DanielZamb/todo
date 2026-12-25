import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addRemoteHost,
  ClientFailure,
  createRouteLadder,
  emptyRemoteHosts,
  findRemoteHost,
  formatRemoteHosts,
  parseRemoteHosts,
  parseRemoteRoute,
  type RemoteHosts,
  type RouteMemory,
  type RouteTimings,
  type RouteTransport,
  remoteOrigin,
  removeRemoteHost,
  replaceRemoteHost,
  routeLabel,
  runtimeFailure,
  selectRemoteHost,
  setRemoteRoutes,
  takeRequestBytes,
} from "@todo/client-core";
import { readFileIfPresent } from "@todo/private-files/read";
import { replaceFile } from "@todo/private-files/replace";
import type {
  DesktopEndpoint,
  DesktopShellActionResult,
  DesktopShellBridge,
  RemoteHostsChange,
  RemoteHostsResult,
  RemoteHostsStatus,
} from "./bridge.ts";
import type { DesktopTransport } from "./endpoint.ts";
import { desktopHttpPipe } from "./http-pipe.ts";
import { holdRequest, sendDesktopHttp } from "./http-send.ts";

export type RemoteHostStorage = {
  read(): RemoteHosts;
  write(hosts: RemoteHosts): void;
};

/** The list of remote hosts in a file that only this account can read. It holds no credential. */
export function remoteHostFile(path: string): RemoteHostStorage {
  return {
    read() {
      try {
        const text = readFileIfPresent(path);
        return text === undefined ? emptyRemoteHosts : parseRemoteHosts(text);
      } catch (error) {
        throw runtimeFailure(
          "runtime",
          error instanceof ClientFailure
            ? `${error.message} It is ${path}.`
            : `The stored list of remote hosts is damaged: ${error instanceof Error ? error.message : path}`,
        );
      }
    },
    write(hosts) {
      const temporary = `${path}.${randomUUID()}`;
      try {
        writeFileSync(temporary, formatRemoteHosts(hosts), {
          flag: "wx",
          mode: 0o600,
        });
        replaceFile(temporary, path);
      } finally {
        rmSync(temporary, { force: true });
      }
    },
  };
}

/** The file-name-safe key of a remote host. Two spellings of a name are one host. */
export const remoteHostKey = (name: string) => name.toLowerCase();

/** Where the credential and the drafts for a remote host live, apart from those for this computer. */
export const remoteHostFolder = (userData: string, key: string) =>
  join(userData, `remote-${key}`);

/** Where the windows are connected while the app does not know which host it should use. */
const nowhere = {
  current: () => undefined,
  http: {
    open: async () => ({ kind: "refused" }),
    read: async () => null,
    cancel: () => {},
    close: () => {},
  },
  discover: async () => {
    throw new Error("Todo does not know which host to use.");
  },
} satisfies Pick<DesktopTransport, "current" | "http" | "discover">;

/**
 * Which host the app talks to: the server on this computer, or a remote host over the best of its routes.
 *
 * When the stored list cannot be read, the app stops instead of guessing: a Task written to the database of this
 * computer would be missing on the host that the user had chosen.
 *
 * Every window keeps one endpoint per host, so a change of route needs no new sign-in and loses no pending
 * change. Only the choice of another host gives a new endpoint, and then each window starts its Session again.
 */
export function desktopHosts({
  local,
  storage,
  useStored = true,
  forget = () => {},
  send = sendDesktopHttp,
  timings,
}: {
  readonly local: DesktopTransport;
  readonly storage: RemoteHostStorage;
  /** False when the user named a database on this computer: that choice wins over the stored one. */
  readonly useStored?: boolean;
  /** Removes what else is stored for a host: its credential and its drafts. */
  readonly forget?: (key: string) => void;
  readonly send?: typeof sendDesktopHttp;
  readonly timings?: Partial<RouteTimings>;
}) {
  const transport: RouteTransport = (request) =>
    holdRequest(request, async () =>
      send(new URL(request.url), {
        method: request.method,
        headers: new Headers(request.headers),
        body:
          takeRequestBytes(request)?.slice().buffer ??
          (request.body ? await request.arrayBuffer() : null),
        signal: request.signal,
      }),
    );

  const statusListeners = new Set<(status: RemoteHostsStatus) => void>();
  const selectionListeners = new Set<() => void>();
  let hosts = emptyRemoteHosts;
  /** Why the stored list cannot be used. */
  let problem: string | undefined;
  /** Nobody has said yet which host to use in place of the one in the damaged list. */
  let stopped = false;
  try {
    hosts = storage.read();
  } catch (error) {
    problem = reason(error);
    stopped = useStored;
  }
  let remote =
    useStored && hosts.selected !== null ? open(hosts.selected) : undefined;

  function open(name: string) {
    const endpoint: DesktopEndpoint = {
      host: name,
      origin: remoteOrigin,
      pin: randomUUID(),
      databaseIdentity: randomUUID(),
    };
    let ladder = climb();
    function climb() {
      const { routes, last_route, confirmed_host_id, confirmed_build } =
        findRemoteHost(hosts, name);
      const next = createRouteLadder({
        routes,
        memory: { last_route, confirmed_host_id, confirmed_build },
        transport,
        remember(memory) {
          if (next === ladder) learn(name, memory);
        },
        ...(timings && { timings }),
      });
      next.subscribe(publish);
      return next;
    }
    const http = desktopHttpPipe(
      () => endpoint,
      (url, options) => {
        const request = new Request(url, options);
        return holdRequest(request, () => ladder.http(request));
      },
    );
    return {
      name,
      current: () => endpoint,
      http,
      diagnostics: () => ladder.diagnostics(),
      check: () => ladder.check(),
      async discover(signal: AbortSignal) {
        await ladder.connect({ signal });
        return endpoint;
      },
      /** Uses the stored routes anew. The windows keep their endpoint and only see a short interruption. */
      reroute() {
        const before = ladder;
        ladder = climb();
        http.close();
        before.close();
      },
      close() {
        http.close();
        ladder.close();
      },
    };
  }

  const stored = (list: RemoteHosts, name: string) =>
    list.remotes.find((entry) => entry.name === name);

  /** Keeps what the routes of `name` told. Losing it only costs a search, so a failure is dropped. */
  function learn(name: string, memory: RouteMemory) {
    const before = findRemoteHost(hosts, name);
    hosts = replaceRemoteHost(hosts, { ...before, ...memory });
    try {
      const list = storage.read();
      const entry = stored(list, name);
      // By now the same name can stand for another computer there.
      if (
        entry &&
        entry.routes.join() === before.routes.join() &&
        entry.confirmed_host_id === before.confirmed_host_id &&
        entry.confirmed_build === before.confirmed_build
      )
        storage.write(replaceRemoteHost(list, { ...entry, ...memory }));
    } catch {}
  }

  /** Another copy of the app may have changed the list since. A change starts from what it says now. */
  function adopt(list: RemoteHosts) {
    const before = remote && findRemoteHost(hosts, remote.name).routes.join();
    hosts = list;
    if (!remote) return;
    const entry = stored(list, remote.name);
    if (!entry) use(null);
    else if (entry.routes.join() !== before) remote.reroute();
  }

  function publish() {
    const current = status();
    for (const listener of statusListeners) listener(current);
  }

  function status(): RemoteHostsStatus {
    return {
      selected: remote?.name ?? null,
      ...(problem !== undefined && { problem }),
      ...(stopped && { stopped }),
      remotes: hosts.remotes.map(({ name, routes }) => ({
        name,
        routes:
          name === remote?.name
            ? remote.diagnostics().routes
            : routes.map((address, index) => {
                const route = parseRemoteRoute(address);
                return {
                  position: index + 1,
                  url: route.url,
                  kind: route.kind,
                  label: routeLabel(route),
                  active: false,
                  check: { state: "untried" },
                };
              }),
      })),
    };
  }

  function use(name: string | null) {
    if (!stopped && name === (remote?.name ?? null)) return;
    const before = target();
    stopped = false;
    remote = name === null ? undefined : open(name);
    if ("close" in before) before.close();
    else before.http.close();
    for (const listener of selectionListeners) listener();
  }

  function apply(change: RemoteHostsChange) {
    if (change.kind === "reload") {
      const list = storage.read();
      problem = undefined;
      adopt(list);
      if (useStored) use(list.selected);
      return;
    }
    if (problem !== undefined) {
      // A list that cannot be read may still be repaired by hand, so it is never overwritten.
      if (change.kind !== "select" || change.name !== null)
        throw runtimeFailure("runtime", problem);
      use(null);
      return;
    }
    adopt(storage.read());
    switch (change.kind) {
      case "add":
        storeOrThrow(addRemoteHost(hosts, change.name, change.routes));
        forget(remoteHostKey(change.name));
        return;
      case "routes": {
        const { name, routes } = findRemoteHost(hosts, change.name);
        const next = setRemoteRoutes(hosts, name, change.routes);
        if (findRemoteHost(next, name).routes.join() === routes.join()) return;
        storeOrThrow(next);
        if (remote?.name === name) remote.reroute();
        return;
      }
      case "remove": {
        const { name } = findRemoteHost(hosts, change.name);
        storeOrThrow(removeRemoteHost(hosts, name));
        if (remote?.name === name) use(null);
        forget(remoteHostKey(name));
        return;
      }
      case "select": {
        const next = selectRemoteHost(hosts, change.name);
        storeOrThrow(next);
        use(next.selected);
      }
    }
  }

  function storeOrThrow(next: RemoteHosts) {
    storage.write(next);
    hosts = next;
  }

  /** Why something that only the computer with the server can do is refused, or undefined when this is that computer. */
  const refusal = () =>
    remote || stopped
      ? {
          ok: false as const,
          code: "failed" as const,
          message: remote
            ? `This works only on the computer that runs the server. Use Todo on ${remote.name}, or choose this computer in Settings.`
            : "Choose which host to use first.",
        }
      : undefined;
  function target() {
    return remote ?? (stopped ? nowhere : local);
  }

  return {
    /** The same operations as the transport to this computer, sent to the host in use. */
    transport: {
      current: () => target().current(),
      http: {
        open: (value) => target().http.open(value),
        read: (value) => target().http.read(value),
        cancel: (value) => target().http.cancel(value),
        close: () => target().http.close(),
      },
      discover: (signal) => target().discover(signal),
      initialize: async (input, signal) =>
        refusal() ?? local.initialize(input, signal),
      resetPassphrase: async (input, signal) =>
        refusal() ?? local.resetPassphrase(input, signal),
    } satisfies DesktopTransport as DesktopTransport,
    /** The key of the remote host in use, or null for this computer. */
    key: () => (remote ? remoteHostKey(remote.name) : null),
    name: () => remote?.name,
    /** True while the app waits for a choice, because it cannot read which host was chosen. */
    stopped: () => stopped,
    status,
    change(change: RemoteHostsChange): RemoteHostsResult {
      let result: RemoteHostsResult | undefined;
      try {
        apply(change);
      } catch (error) {
        const message = reason(error);
        if (problem !== undefined) problem = message;
        result = { ok: false, message };
      }
      publish();
      return result ?? { ok: true, status: status() };
    },
    /** Asks every route now, for a button or after the computer woke up. */
    async check(): Promise<RemoteHostsStatus> {
      await remote?.check().catch(() => {});
      return status();
    },
    subscribe(listener: (status: RemoteHostsStatus) => void) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    /** Called after the app started to use another host. */
    subscribeSelection(listener: () => void) {
      selectionListeners.add(listener);
      return () => {
        selectionListeners.delete(listener);
      };
    },
    close() {
      remote?.close();
    },
  };
}

export type DesktopHosts = ReturnType<typeof desktopHosts>;

function reason(error: unknown) {
  return error instanceof ClientFailure
    ? error.message
    : "The list of remote hosts could not be read or saved.";
}

/** Attachment and Snapshot paths belong to the host. The same path here could be another file. */
export function shellForHost(
  shell: DesktopShellBridge,
  name: () => string | undefined,
): DesktopShellBridge {
  const elsewhere = (): DesktopShellActionResult | undefined => {
    const host = name();
    return host === undefined
      ? undefined
      : {
          ok: false,
          code: "unavailable",
          message: `This file is on ${host}. Open it there.`,
        };
  };
  return {
    openAttachment: async (input) =>
      (input.kind === "link" ? undefined : elsewhere()) ??
      shell.openAttachment(input),
    revealAttachment: async (input) =>
      elsewhere() ?? shell.revealAttachment(input),
    revealSnapshot: async (input) => elsewhere() ?? shell.revealSnapshot(input),
  };
}
