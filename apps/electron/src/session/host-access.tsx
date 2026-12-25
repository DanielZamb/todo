import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import type {
  DesktopBridge,
  DesktopRemoteBridge,
} from "../../desktop/bridge.ts";
import type { HostSummary } from "../settings/remote-hosts.ts";
import { RouteList } from "../settings/remote-hosts-settings.tsx";
import { RouteBadge } from "../settings/route-badge.tsx";
import { AccessPane } from "./access.tsx";

/** The host that a page waits for, how its routes do, and the way to another one. */
export function HostAccess({
  bridge,
  host,
}: {
  readonly bridge: Pick<DesktopBridge, "settings">;
  readonly host: HostSummary;
}) {
  return (
    <div className="access-host">
      <RouteBadge host={host} />
      {host.tone === "bad" && (
        <RouteList host={host.name} routes={host.routes} />
      )}
      {bridge.settings && (
        <Button
          className="access-method"
          onClick={() => void bridge.settings?.openWindow()}
        >
          Change host…
        </Button>
      )}
    </div>
  );
}

/** Todo does not know which host to use. Opening the database of this computer instead would hide that. */
export function ChooseHostPage({
  remote,
  problem,
}: {
  readonly remote: Pick<DesktopRemoteBridge, "change">;
  readonly problem: string | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  async function change(
    next: Parameters<DesktopRemoteBridge["change"]>[0],
    otherwise: string,
  ) {
    setBusy(true);
    setFailed(undefined);
    const result = await remote.change(next).catch(() => undefined);
    setBusy(false);
    if (!result?.ok) setFailed(otherwise);
  }
  return (
    <AccessPane title="Todo cannot read its list of hosts">
      <p role="alert">{problem}</p>
      <p>
        So it does not know whether you use this computer or another one, and it
        has opened neither. Repair the file and try again, or use this computer
        for now. The file stays as it is.
      </p>
      {failed && <p role="status">{failed}</p>}
      <Button
        disabled={busy}
        data-testid="hosts-try-again"
        onClick={() =>
          void change({ kind: "reload" }, "The list still cannot be read.")
        }
      >
        Try again
      </Button>
      <Button
        className="access-secondary"
        disabled={busy}
        data-testid="hosts-use-this-computer"
        onClick={() =>
          void change(
            { kind: "select", name: null },
            "Todo could not change the host.",
          )
        }
      >
        Use this computer
      </Button>
    </AccessPane>
  );
}
