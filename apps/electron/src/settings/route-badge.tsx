import type { DesktopBridge } from "../../desktop/bridge.ts";
import {
  type HostSummary,
  hostSummary,
  routeState,
  useRemoteHosts,
} from "./remote-hosts.ts";
import "./remote-hosts.css";

/** Which host the Tasks come from and over which route, kept up to date while the app is open. */
export function RouteBadge({ host }: { readonly host: HostSummary }) {
  return (
    <p
      className="route-badge"
      data-tone={host.tone}
      data-active="true"
      data-testid="route-badge"
      role="status"
      title={host.routes
        .map(
          (route) => `${route.label} ${route.url}: ${routeState(route).text}`,
        )
        .join("\n")}
    >
      <span className="route-dot" aria-hidden="true" />
      <strong className="truncate">{host.name}</strong>
      <span className="route-badge-kind">{host.route}</span>
      {host.latency && <small aria-hidden="true">{host.latency}</small>}
    </p>
  );
}

/** The badge in the shell. The server on this computer needs none, so then nothing is drawn. */
export function ShellHost({
  bridge,
}: {
  readonly bridge: Pick<DesktopBridge, "remote">;
}) {
  const host = hostSummary(useRemoteHosts(bridge));
  return host ? (
    <div className="shell-host">
      <RouteBadge host={host} />
    </div>
  ) : null;
}
