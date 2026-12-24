import { reservedPorts } from "@todo/contract";
import { invalidArgs } from "./failures.ts";

/** How a route reaches its host. A later kind of route is a new member here and a new label below. */
export type RouteKind = "loopback" | "lan" | "tailnet" | "public";

export type RemoteRoute = {
  /** An HTTP origin: scheme, host and port, with no trailing slash. */
  readonly url: string;
  readonly kind: RouteKind;
};

const lanSuffixes = [".local", ".lan", ".internal", ".home.arpa"] as const;

function ipv4Kind(host: string): RouteKind | undefined {
  const parts = /^(\d+)\.(\d+)\.\d+\.\d+$/u.exec(host);
  if (!parts) return undefined;
  const first = Number(parts[1]);
  const second = Number(parts[2]);
  if (first === 127) return "loopback";
  if (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254)
  )
    return "lan";
  return first === 100 && second >= 64 && second <= 127 ? "tailnet" : "public";
}

function ipv6Kind(host: string): RouteKind {
  if (host === "::1") return "loopback";
  if (host.startsWith("fd7a:115c:a1e0:")) return "tailnet";
  return /^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/u.test(host)
    ? "lan"
    : "public";
}

function hostKind(host: string): RouteKind {
  if (host.startsWith("[")) return ipv6Kind(host.slice(1, -1));
  const address = ipv4Kind(host);
  if (address) return address;
  if (host === "localhost") return "loopback";
  if (host.endsWith(".ts.net")) return "tailnet";
  return !host.includes(".") ||
    lanSuffixes.some((suffix) => host.endsWith(suffix))
    ? "lan"
    : "public";
}

/**
 * Reads one route address. A refusal never repeats the input, because a pasted
 * address can hold a password or an Access Token.
 */
export function parseRemoteRoute(input: string): RemoteRoute {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw invalidArgs(
      "A route must be a full address, for example http://192.168.1.20:4311 or https://host.tailnet.ts.net.",
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw invalidArgs("A route must start with http:// or https://.");
  if (url.username || url.password)
    throw invalidArgs(
      "A route cannot hold a user name or password. The credential is stored apart from the route.",
    );
  if (url.pathname !== "/" || url.search || url.hash || /[?#]/u.test(input))
    throw invalidArgs(
      "A route is only a scheme, a host and a port, without a path or query.",
    );
  const host = url.hostname.replace(/\.$/u, "");
  if (host === "" || host === "0.0.0.0" || host === "[::]")
    throw invalidArgs("A route must name the host to reach.");
  if (
    !host.startsWith("[") &&
    !/^(?=.{1,253}$)[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)*$/u.test(
      host,
    )
  )
    throw invalidArgs("A route has a host name that is not valid.");
  const port = Number(url.port);
  if (url.port === "0" || (reservedPorts as readonly number[]).includes(port))
    throw invalidArgs("A route cannot use port 0, 4310 or 14310.");
  const kind = hostKind(host);
  if (url.protocol === "http:" && kind === "public")
    throw invalidArgs(
      "A public host needs https://. Plain http:// would send the credential unencrypted across the internet.",
    );
  return {
    url: `${url.protocol}//${host}${url.port ? `:${url.port}` : ""}`,
    kind,
  };
}

export function routeLabel({ kind, url }: RemoteRoute): string {
  switch (kind) {
    case "loopback":
      return "This computer";
    case "lan":
      return "Direct LAN";
    case "tailnet":
      return url.startsWith("https:") ? "Tailscale Serve" : "Tailscale address";
    case "public":
      return "Public HTTPS";
  }
}

/**
 * Whether reaching this address proves which host answered: a certificate does,
 * and so does never leaving the computer. A LAN address over plain HTTP does not,
 * because another network can give the same address to another machine.
 */
export const routeProvesHost = ({ kind, url }: RemoteRoute) =>
  kind === "loopback" || url.startsWith("https:");
