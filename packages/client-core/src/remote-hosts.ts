import { Schema } from "effect";
import { invalidArgs, runtimeFailure } from "./failures.ts";
import { parseRemoteRoute, routeProvesHost } from "./remote-address.ts";
import { emptyRouteMemory, type RouteMemory } from "./route-types.ts";

/** A named remote host and its routes, first is highest. It never holds a credential. */
export type RemoteHost = RouteMemory & {
  readonly name: string;
  readonly routes: readonly string[];
};

export type RemoteHosts = {
  readonly version: 1;
  /** The host that commands and windows use when none is named, or null for this computer. */
  readonly selected: string | null;
  readonly remotes: readonly RemoteHost[];
};

export const maxRemoteRoutes = 8;
export const emptyRemoteHosts: RemoteHosts = {
  version: 1,
  selected: null,
  remotes: [],
};

const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.Literal(1),
      selected: Schema.NullOr(Schema.String),
      remotes: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          routes: Schema.Array(Schema.String),
          last_route: Schema.NullOr(Schema.String),
          // Absent from a list that was stored before hosts had an id.
          confirmed_host_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
          confirmed_build: Schema.NullOr(Schema.String),
        }),
      ),
    }),
  ),
);

/** Reads a stored list. A damaged one is refused: guessing could send a Task to another database. */
export function parseRemoteHosts(text: string): RemoteHosts {
  try {
    const { selected, remotes } = decode(text);
    const hosts = remotes.reduce<RemoteHosts>(
      (
        read,
        { name, routes, last_route, confirmed_host_id = null, confirmed_build },
      ) =>
        replaceRemoteHost(addRemoteHost(read, name, routes), {
          name,
          routes: readRoutes(routes),
          last_route,
          confirmed_host_id,
          confirmed_build,
        }),
      emptyRemoteHosts,
    );
    return selectRemoteHost(hosts, selected);
  } catch {
    throw runtimeFailure(
      "runtime",
      "The stored list of remote hosts is damaged. Restore or remove it, then add the hosts again.",
    );
  }
}

export const formatRemoteHosts = (hosts: RemoteHosts) =>
  `${JSON.stringify(hosts, null, 2)}\n`;

export function parseRemoteHostName(name: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(name))
    throw invalidArgs(
      "A remote host name has 1 to 64 letters, digits, hyphens or underscores, and starts with a letter or digit.",
    );
  if (name.toLowerCase() === "local")
    throw invalidArgs(
      'The name "local" means the server on this computer. Choose another name.',
    );
  return name;
}

const same = (left: string, right: string) =>
  left.toLowerCase() === right.toLowerCase();

export function findRemoteHost(hosts: RemoteHosts, name: string): RemoteHost {
  const found = hosts.remotes.find((remote) => same(remote.name, name));
  if (found) return found;
  throw invalidArgs(
    hosts.remotes.length === 0
      ? "No remote host is stored yet. Add one with todo remote add <name> <address>."
      : `No remote host has that name. Stored: ${hosts.remotes.map((remote) => remote.name).join(", ")}.`,
  );
}

function readRoutes(routes: readonly string[]) {
  const urls = routes.map((route) => parseRemoteRoute(route).url);
  if (urls.length === 0)
    throw invalidArgs("A remote host needs at least one route.");
  if (urls.length > maxRemoteRoutes)
    throw invalidArgs(`A remote host has at most ${maxRemoteRoutes} routes.`);
  const repeated = urls.find((url, index) => urls.indexOf(url) !== index);
  if (repeated)
    throw invalidArgs(`The route ${repeated} is given more than once.`);
  return urls;
}

export function addRemoteHost(
  hosts: RemoteHosts,
  name: string,
  routes: readonly string[],
): RemoteHosts {
  parseRemoteHostName(name);
  if (hosts.remotes.some((remote) => same(remote.name, name)))
    throw invalidArgs(
      `A remote host named ${name} exists already. Change its routes, or remove it first.`,
    );
  return {
    ...hosts,
    remotes: [
      ...hosts.remotes,
      { name, routes: readRoutes(routes), ...emptyRouteMemory },
    ],
  };
}

export const removeRemoteHost = (
  hosts: RemoteHosts,
  name: string,
): RemoteHosts => {
  const { name: stored } = findRemoteHost(hosts, name);
  return {
    ...hosts,
    selected: hosts.selected === stored ? null : hosts.selected,
    remotes: hosts.remotes.filter((remote) => remote.name !== stored),
  };
};

export const replaceRemoteHost = (
  hosts: RemoteHosts,
  next: RemoteHost,
): RemoteHosts => ({
  ...hosts,
  remotes: hosts.remotes.map((remote) =>
    remote.name === next.name ? next : remote,
  ),
});

const proves = (url: string) => routeProvesHost(parseRemoteRoute(url));

/**
 * Stores new routes. What was learned about a route that is gone is forgotten with it, and so is who the host is when
 * none of the routes that could say so remains: the new ones may lead to another host.
 */
export function setRemoteRoutes(
  hosts: RemoteHosts,
  name: string,
  routes: readonly string[],
): RemoteHosts {
  const remote = findRemoteHost(hosts, name);
  const urls = readRoutes(routes);
  const confirmed = remote.routes.some(
    (url) => proves(url) && urls.includes(url),
  );
  return replaceRemoteHost(hosts, {
    ...remote,
    ...(!confirmed && { confirmed_host_id: null, confirmed_build: null }),
    routes: urls,
    last_route:
      remote.last_route !== null && urls.includes(remote.last_route)
        ? remote.last_route
        : null,
  });
}

/** Adds a route before the one at `position`, or last. Positions start at 1. */
export function addRemoteRoute(
  hosts: RemoteHosts,
  name: string,
  route: string,
  position?: number,
): RemoteHosts {
  const { routes } = findRemoteHost(hosts, name);
  if (
    position !== undefined &&
    (!Number.isInteger(position) ||
      position < 1 ||
      position > routes.length + 1)
  )
    throw invalidArgs(`The position must be from 1 to ${routes.length + 1}.`);
  const at = (position ?? routes.length + 1) - 1;
  return setRemoteRoutes(hosts, name, [
    ...routes.slice(0, at),
    route,
    ...routes.slice(at),
  ]);
}

/** Finds a stored route by its address or its position. */
function storedRoute({ name, routes }: RemoteHost, route: string) {
  const url = /^\d{1,2}$/u.test(route)
    ? routes[Number(route) - 1]
    : parseRemoteRoute(route).url;
  if (url !== undefined && routes.includes(url)) return url;
  throw invalidArgs(
    `No such route. ${name} has: ${routes.map((stored, index) => `${index + 1}. ${stored}`).join(", ")}.`,
  );
}

export function removeRemoteRoute(
  hosts: RemoteHosts,
  name: string,
  route: string,
): RemoteHosts {
  const remote = findRemoteHost(hosts, name);
  const url = storedRoute(remote, route);
  if (remote.routes.length === 1)
    throw invalidArgs(
      "This is the only route. Add another one first, or remove the remote host.",
    );
  return setRemoteRoutes(
    hosts,
    name,
    remote.routes.filter((stored) => stored !== url),
  );
}

/** Stores the same routes in a new order. Each is named once, by address or by its present position. */
export function reorderRemoteRoutes(
  hosts: RemoteHosts,
  name: string,
  order: readonly string[],
): RemoteHosts {
  const remote = findRemoteHost(hosts, name);
  const routes = order.map((route) => storedRoute(remote, route));
  if (
    routes.length !== remote.routes.length ||
    new Set(routes).size !== routes.length
  )
    throw invalidArgs(
      `Name each of the ${remote.routes.length} routes once, first the one to prefer.`,
    );
  return setRemoteRoutes(hosts, name, routes);
}

export const selectRemoteHost = (
  hosts: RemoteHosts,
  name: string | null,
): RemoteHosts => ({
  ...hosts,
  selected: name === null ? null : findRemoteHost(hosts, name).name,
});
