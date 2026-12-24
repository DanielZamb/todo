import {
  createClient,
  createRouteLadder,
  findRemoteHost,
  isWriteMethod,
  type RequestOptions,
  type RouteTransport,
  remoteOrigin,
  type SpanObserver,
} from "@todo/client-core";
import type { Health } from "@todo/contract";
import { CliFailure } from "./output.ts";
import { readRemotes, rememberRoute, remoteDatabase } from "./remote-store.ts";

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
  const { name, routes, ...memory } = findRemoteHost(
    readRemotes(directory),
    requested,
  );
  // Only a command that changes something may also change the stored list.
  let writes = false;
  const remember = () => {
    if (writes) rememberRoute(directory, name, ladder.memory());
  };
  const ladder = createRouteLadder({
    routes,
    memory,
    remember,
    ...(transport && { transport }),
  });
  const client = createClient({
    baseUrl: remoteOrigin,
    http: async (request) => {
      const response = await ladder.http(request);
      if (isWriteMethod(request.method) && !writes) {
        writes = true;
        remember();
      }
      return response;
    },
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
      const { health } = await ladder.connect(options);
      return { client, health };
    },
    initialize: () => Promise.reject(onHostOnly("todo init", name)),
    resetPassphrase: () =>
      Promise.reject(onHostOnly("todo reset-passphrase", name)),
  };
}
