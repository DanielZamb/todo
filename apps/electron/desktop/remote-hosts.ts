import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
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
  type RouteTimings,
  type RouteTransport,
  remoteOrigin,
  removeRemoteHost,
  replaceRemoteHost,
  routeLabel,
  selectRemoteHost,
  setRemoteRoutes,
  takeRequestBytes,
} from "@todo/client-core";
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
      let text: string;
      try {
        text = readFileSync(path, "utf8");
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        )
          return emptyRemoteHosts;
        throw error;
      }
      return parseRemoteHosts(text);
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

/**
 * Which host the app talks to: the server on this computer, or a remote host over the best of its routes.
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
  let problem: string | undefined;
  try {
    hosts = storage.read();
  } catch (error) {
    problem = reason(error);
  }
  let remote =
    useStored && hosts.selected !== null ? open(hosts.selected) : undefined;

  function open(name: string) {
    const endpoint: DesktopEndpoint = {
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
          if (next !== ladder) return;
          save(
            replaceRemoteHost(hosts, {
              ...findRemoteHost(hosts, name),
              ...memory,
            }),
          );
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
      endpoint,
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

  function save(next: RemoteHosts) {
    hosts = next;
    try {
      storage.write(next);
    } catch {
      // Only what was learned about the routes is lost, and that costs a search.
    }
  }

  function publish() {
    const current = status();
    for (const listener of statusListeners) listener(current);
  }

  function status(): RemoteHostsStatus {
    return {
      selected: remote?.name ?? null,
      ...(problem !== undefined && { problem }),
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
    if (name === (remote?.name ?? null)) return;
    const before = remote;
    remote = name === null ? undefined : open(name);
    if (before) before.close();
    else local.http.close();
    for (const listener of selectionListeners) listener();
  }

  function apply(change: RemoteHostsChange) {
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

  const hostOnly = () => ({
    ok: false as const,
    code: "failed" as const,
    message: `This works only on the computer that runs the server. Use Todo on ${remote?.name}, or choose this computer in Settings.`,
  });
  const target = () => remote ?? local;

  return {
    /** The same operations as the transport to this computer, sent to the host in use. */
    transport: {
      current: () => (remote ? remote.endpoint : local.current()),
      http: {
        open: (value) => target().http.open(value),
        read: (value) => target().http.read(value),
        cancel: (value) => target().http.cancel(value),
        close: () => target().http.close(),
      },
      discover: (signal) => target().discover(signal),
      initialize: async (input, signal) =>
        remote ? hostOnly() : local.initialize(input, signal),
      resetPassphrase: async (input, signal) =>
        remote ? hostOnly() : local.resetPassphrase(input, signal),
    } satisfies DesktopTransport as DesktopTransport,
    /** The key of the remote host in use, or null for this computer. */
    key: () => (remote ? remoteHostKey(remote.name) : null),
    name: () => remote?.name,
    status,
    change(change: RemoteHostsChange): RemoteHostsResult {
      try {
        // A list that cannot be read may still be repaired by hand, so it is never overwritten.
        if (problem !== undefined) return { ok: false, message: problem };
        apply(change);
      } catch (error) {
        return { ok: false, message: reason(error) };
      }
      publish();
      return { ok: true, status: status() };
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
