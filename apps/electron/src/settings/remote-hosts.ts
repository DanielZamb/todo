import type { RouteReport } from "@todo/client-core";
import { useEffect, useState } from "react";
import type { DesktopBridge, RemoteHostsStatus } from "../../desktop/bridge.ts";

/** The stored hosts and the live state of the routes to the one in use. Undefined where the app has none. */
export function useRemoteHosts(
  { remote }: Pick<DesktopBridge, "remote">,
  /** False while nothing shows the state, so that a new latency does not draw the page again. */
  shown = true,
) {
  const [status, setStatus] = useState<RemoteHostsStatus>();
  useEffect(() => {
    if (!remote || !shown) return;
    let live = true;
    const stop = remote.onStatusChanged((next) => {
      live = false;
      setStatus(next);
    });
    remote.status().then(
      (first) => {
        // A change that arrived in the meantime is newer than this answer.
        if (live) setStatus(first);
      },
      () => {},
    );
    return () => {
      live = false;
      stop();
    };
  }, [remote, shown]);
  return status;
}

export type RouteTone = "good" | "wait" | "bad";

const milliseconds = (latency: number) =>
  `${latency < 10 ? Math.max(0.1, latency).toFixed(1) : Math.round(latency)} ms`;

/** One route in words: what it is doing now, or why it cannot be used. */
export function routeState({ active, check }: RouteReport): {
  readonly tone: RouteTone;
  readonly text: string;
} {
  switch (check.state) {
    case "untried":
      return { tone: "wait", text: "Not checked" };
    case "reachable":
      return {
        tone: "good",
        text: `${active ? "In use" : "Ready"} · ${milliseconds(check.latency_ms)}`,
      };
    case "failed":
      return { tone: "bad", text: check.message };
  }
}

export type HostSummary = {
  readonly name: string;
  readonly tone: RouteTone;
  /** The kind of the route in use, such as "Direct LAN", or that there is none. */
  readonly route: string;
  readonly latency?: string;
  readonly routes: readonly RouteReport[];
};

/** The remote host in use and its route. Undefined for the server on this computer. */
export function hostSummary(
  status: RemoteHostsStatus | undefined,
): HostSummary | undefined {
  const remote = status?.remotes.find(({ name }) => name === status.selected);
  if (!remote) return undefined;
  const { name, routes } = remote;
  const active = routes.find((route) => route.active);
  if (active)
    return {
      name,
      tone: "good",
      route: active.label,
      ...(active.check.state === "reachable" && {
        latency: milliseconds(active.check.latency_ms),
      }),
      routes,
    };
  return routes.every(({ check }) => check.state === "failed")
    ? { name, tone: "bad", route: "No route answers", routes }
    : { name, tone: "wait", route: "Looking for a route", routes };
}

/** The addresses with one of them moved before its neighbour. */
export function promoteRoute(
  routes: readonly Pick<RouteReport, "url">[],
  index: number,
) {
  const urls = routes.map(({ url }) => url);
  const [moved] = urls.splice(index, 1);
  if (moved !== undefined) urls.splice(Math.max(0, index - 1), 0, moved);
  return urls;
}
