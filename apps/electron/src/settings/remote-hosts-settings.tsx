import type { RouteReport } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { type FormEvent, useId, useState } from "react";
import type {
  DesktopBridge,
  DesktopRemoteBridge,
  RemoteHostsChange,
  RemoteHostsStatus,
} from "../../desktop/bridge.ts";
import { Icon } from "../shell/icons.tsx";
import { PlainLanWarning, RemoveHostDialog } from "./remote-host-warnings.tsx";
import { promoteRoute, routeState, useRemoteHosts } from "./remote-hosts.ts";
import "./reachability-settings.css";
import "./remote-hosts.css";

/** Chooses which server the app uses: the one on this computer, or one on another computer over its routes. */
export function RemoteHostsSettings({
  bridge,
}: {
  readonly bridge: Pick<DesktopBridge, "remote">;
}) {
  const status = useRemoteHosts(bridge);
  return bridge.remote && status ? (
    <RemoteHosts remote={bridge.remote} status={status} />
  ) : null;
}

export function RemoteHosts({
  remote,
  status,
  initialAdding = false,
}: {
  readonly remote: Pick<DesktopRemoteBridge, "change" | "check">;
  readonly status: RemoteHostsStatus;
  readonly initialAdding?: boolean;
}) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(initialAdding);
  const [removing, setRemoving] = useState<string>();

  async function run(work: () => Promise<string | undefined>) {
    setBusy(true);
    setError(undefined);
    let message: string | undefined;
    try {
      message = await work();
    } catch {
      message = "Todo could not change the remote hosts. Try again.";
    }
    setError(message);
    setBusy(false);
    return message === undefined;
  }
  const change = (next: RemoteHostsChange) =>
    run(async () => {
      const result = await remote.change(next);
      return result.ok ? undefined : result.message;
    });

  const problem = status.problem ?? error;
  return (
    <section
      className="reachability-settings"
      aria-labelledby="remote-hosts-title"
      data-testid="remote-hosts-settings"
    >
      <div className="reachability-settings-head">
        <h2 id="remote-hosts-title">Remote hosts</h2>
        <p className="reachability-settings-meta">
          Use the server on this computer, or one on another computer over your
          LAN or Tailscale. Todo takes the first route that answers.
        </p>
      </div>
      <div
        className="remote-hosts"
        role="radiogroup"
        aria-labelledby="remote-hosts-title"
      >
        <HostChoice
          name="This computer"
          checked={status.selected === null && !status.stopped}
          disabled={busy}
          choose={() => void change({ kind: "select", name: null })}
        />
        {status.remotes.map(({ name, routes }) => (
          <div key={name} className="remote-host">
            <HostChoice
              name={name}
              checked={status.selected === name}
              disabled={busy}
              choose={() => void change({ kind: "select", name })}
            />
            <Routes
              host={name}
              routes={routes}
              disabled={busy}
              change={(next) => change({ kind: "routes", name, routes: next })}
              remove={() => setRemoving(name)}
              check={
                status.selected === name
                  ? () =>
                      void run(async () => {
                        await remote.check();
                        return undefined;
                      })
                  : undefined
              }
            />
          </div>
        ))}
      </div>
      {problem && (
        <p className="reachability-error" role="alert">
          {problem}
        </p>
      )}
      {removing !== undefined && (
        <RemoveHostDialog
          name={removing}
          cancel={() => setRemoving(undefined)}
          remove={() => {
            setRemoving(undefined);
            void change({ kind: "remove", name: removing });
          }}
        />
      )}
      {adding ? (
        <AddHost
          disabled={busy}
          cancel={() => {
            setAdding(false);
            setError(undefined);
          }}
          add={async (name, routes) => {
            if (await change({ kind: "add", name, routes })) setAdding(false);
          }}
        />
      ) : (
        <div className="reachability-controls">
          <Button
            type="button"
            data-variant="outline"
            data-testid="remote-host-add-open"
            disabled={busy || status.problem !== undefined}
            onClick={() => setAdding(true)}
          >
            Add a remote host
          </Button>
          {status.problem !== undefined && (
            <Button
              type="button"
              data-variant="outline"
              data-testid="remote-hosts-reload"
              disabled={busy}
              onClick={() => void change({ kind: "reload" })}
            >
              Try again
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function HostChoice({
  name,
  checked,
  disabled,
  choose,
}: {
  readonly name: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly choose: () => void;
}) {
  return (
    <label className="remote-host-choice">
      <input
        type="radio"
        name="todo-host"
        checked={checked}
        disabled={disabled}
        onChange={choose}
      />
      <span className="truncate">{name}</span>
    </label>
  );
}

function Routes({
  host,
  routes,
  disabled,
  change,
  remove,
  check,
}: {
  readonly host: string;
  readonly routes: readonly RouteReport[];
  readonly disabled: boolean;
  readonly change: (routes: readonly string[]) => Promise<boolean>;
  readonly remove: () => void;
  readonly check: (() => void) | undefined;
}) {
  const [address, setAddress] = useState("");
  const urls = routes.map(({ url }) => url);
  async function addRoute(event: FormEvent) {
    event.preventDefault();
    if (address.trim() === "") return;
    if (await change([...urls, address.trim()])) setAddress("");
  }
  return (
    <div className="remote-host-routes">
      <RouteList
        host={host}
        routes={routes}
        actions={(route, index) => (
          <>
            {index > 0 && (
              <Button
                type="button"
                data-variant="ghost"
                disabled={disabled}
                aria-label={`Prefer ${route.label} ${route.url}`}
                onClick={() => void change(promoteRoute(routes, index))}
              >
                Move up
              </Button>
            )}
            {routes.length > 1 && (
              <Button
                type="button"
                data-variant="ghost"
                disabled={disabled}
                aria-label={`Remove ${route.label} ${route.url}`}
                onClick={() =>
                  void change(urls.filter((url) => url !== route.url))
                }
              >
                Remove
              </Button>
            )}
          </>
        )}
      />
      <PlainLanWarning addresses={[...urls, address]} />
      {address.trim() !== "" && (
        <p className="reachability-hint" data-testid="route-add-warning">
          The sign-in saved for {host} is sent over this route too, so the
          address must lead to the same Todo server as the others.
        </p>
      )}
      <form className="reachability-controls" onSubmit={addRoute}>
        <input
          type="text"
          className="reachability-input"
          aria-label={`Another address of ${host}`}
          placeholder="Another address"
          spellCheck={false}
          value={address}
          disabled={disabled}
          onChange={(event) => setAddress(event.currentTarget.value)}
        />
        <Button
          type="submit"
          data-variant="outline"
          disabled={disabled || address.trim() === ""}
        >
          Add route
        </Button>
        {check && (
          <Button
            type="button"
            data-variant="outline"
            disabled={disabled}
            onClick={check}
          >
            <Icon name="refresh" /> Check now
          </Button>
        )}
        <Button
          type="button"
          data-variant="ghost"
          className="remote-host-remove"
          disabled={disabled}
          aria-label={`Remove ${host} and its saved sign-in`}
          onClick={remove}
        >
          Remove host
        </Button>
      </form>
    </div>
  );
}

/** The routes of a host in the order they are tried, each with its state now. */
export function RouteList({
  host,
  routes,
  actions,
}: {
  readonly host: string;
  readonly routes: readonly RouteReport[];
  readonly actions?: (route: RouteReport, index: number) => React.ReactNode;
}) {
  return (
    <ol className="route-list" aria-label={`Routes to ${host}`}>
      {routes.map((route, index) => {
        const { tone, text } = routeState(route);
        return (
          <li key={route.url} data-tone={tone} data-active={route.active}>
            <span className="route-dot" aria-hidden="true" />
            <div className="route-text">
              <strong>{route.label}</strong>
              <span>{route.url.replace(/^https?:\/\//u, "")}</span>
              <span className="route-state">{text}</span>
            </div>
            {actions && (
              <div className="route-actions">{actions(route, index)}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function AddHost({
  disabled,
  add,
  cancel,
}: {
  readonly disabled: boolean;
  readonly add: (name: string, routes: readonly string[]) => Promise<void>;
  readonly cancel: () => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [lan, setLan] = useState("");
  const [tailscale, setTailscale] = useState("");
  // The LAN comes first: it is the shorter way when both answer.
  const routes = [lan, tailscale].map((route) => route.trim()).filter(Boolean);
  const field = (
    key: string,
    label: string,
    placeholder: string,
    value: string,
    set: (value: string) => void,
  ) => (
    <div className="reachability-row">
      <label className="reachability-label" htmlFor={`${id}-${key}`}>
        {label}
      </label>
      <input
        id={`${id}-${key}`}
        type="text"
        className="reachability-input remote-host-input"
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        value={value}
        disabled={disabled}
        onChange={(event) => set(event.currentTarget.value)}
      />
    </div>
  );
  return (
    <form
      className="reachability-card"
      data-testid="remote-host-add"
      onSubmit={(event) => {
        event.preventDefault();
        void add(name.trim(), routes);
      }}
    >
      {field("name", "Name", "desk", name, setName)}
      {field("lan", "LAN address", "http://192.168.1.20:4311", lan, setLan)}
      {field(
        "tailscale",
        "Tailscale Serve address",
        "https://desk.your-tailnet.ts.net",
        tailscale,
        setTailscale,
      )}
      <PlainLanWarning addresses={routes} />
      <div className="reachability-controls">
        <Button
          type="submit"
          data-variant="solid"
          disabled={disabled || name.trim() === "" || routes.length === 0}
        >
          Add host
        </Button>
        <Button
          type="button"
          data-variant="ghost"
          disabled={disabled}
          onClick={cancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
