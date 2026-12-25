import {
  createClient,
  createRouteLadder,
  findRemoteHost,
  isWriteMethod,
  parseRemoteRoute,
  type RemoteHost,
  type RequestOptions,
  type RouteTransport,
  remoteOrigin,
  routeProvesHost,
  type SpanObserver,
} from "@todo/client-core";
import type { Health } from "@todo/contract";
import { CliFailure } from "./output.ts";
import {
  readRemotes,
  readRests,
  rememberRoute,
  remoteDatabase,
  saveRests,
} from "./remote-store.ts";
import { remoteWaiting } from "./remote-waiting.ts";

/** The passphrase and the list of Profiles are set through a socket that never leaves its computer. */
const onHostOnly = (command: string, name: string) =>
  new CliFailure(
    2,
    "invalid_args",
    `${command} works only on the host itself. Run it on ${name}, or add --remote local for the server on this computer.`,
  );

export function refuseRemote(command: string, name: string | undefined) {
  if (name !== undefined) throw onHostOnly(command, name);
}

/** What a command needs from a server. The server on this computer and a remote host both give it. */
export function remoteServer({
  directory,
  name: requested,
  options,
  observe,
  transport,
}: {
  readonly directory: string;
  readonly name: string;
  readonly options: RequestOptions;
  readonly observe?: SpanObserver | undefined;
  readonly transport?: RouteTransport | undefined;
}) {
  const found = findRemoteHost(readRemotes(directory), requested);
  const { name, routes } = found;
  let stored: RemoteHost | undefined = found;
  const unproven = routes.some(
    (url) => !routeProvesHost(parseRemoteRoute(url)),
  );
  // A command that only reads writes nothing, with one exception: a route that proves nothing is refused until the
  // host is confirmed, so a confirmation is kept for it, whichever command got it.
  let writes = false;
  const remember = () => {
    const learned = ladder.memory();
    if (!stored) return;
    if (writes) stored = rememberRoute(directory, stored, learned);
    else if (
      unproven &&
      (learned.confirmed_host_id !== stored.confirmed_host_id ||
        learned.confirmed_build !== stored.confirmed_build)
    )
      stored = rememberRoute(directory, stored, {
        ...learned,
        last_route: stored.last_route,
      });
  };
  const ladder = createRouteLadder({
    routes,
    memory: found,
    remember,
    rests: readRests(directory, name),
    rested: (rests) => saveRests(directory, name, rests),
    ...(transport && { transport }),
  });
  const waiting = remoteWaiting(name);
  const client = createClient({
    baseUrl: remoteOrigin,
    http: waiting.http(async (request) => {
      const response = await ladder.http(request);
      if (isWriteMethod(request.method) && !writes) {
        writes = true;
        remember();
      }
      return response;
    }),
    ...(observe && { observe }),
  });
  return {
    database: remoteDatabase(directory, name),
    remote: name,
    ladder,
    client,
    async connect(): Promise<{
      readonly client: typeof client;
      readonly health: Health;
    }> {
      const { health } = await waiting.during(ladder.connect(options));
      return { client, health };
    },
    /** Asks every route, for a report about them. */
    check: () => waiting.during(ladder.connect({ complete: true })),
    close: ladder.finish,
    initialize: () => Promise.reject(onHostOnly("todo init", name)),
    resetPassphrase: () =>
      Promise.reject(onHostOnly("todo reset-passphrase", name)),
  };
}
