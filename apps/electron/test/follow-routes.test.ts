import { join } from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import type { DesktopRemoteBridge } from "../desktop/bridge.ts";
import { remoteHostFile } from "../desktop/remote-hosts.ts";
import { followRoutes } from "../src/session/follow-routes.ts";
import type { View } from "../src/session/session-types.ts";
import {
  active,
  cleanups,
  hostsOver,
  scratch,
  server,
} from "./remote-window.ts";

const everyMs = 25;
const unavailable: View = {
  kind: "unavailable",
  error: "No route answers.",
  canSignOut: true,
};

/** A session that only has a view, and counts how often it was connected again. */
function windowWith(first: View) {
  let view = first;
  const listeners = new Set<() => void>();
  const show = (next: View) => {
    view = next;
    for (const listener of listeners) listener();
  };
  const session = {
    getView: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    retry: vi.fn(async () => {}),
  };
  return { session, show };
}

async function chosen(select = true) {
  const remote = await server(1);
  const { hosts } = hostsOver(remoteHostFile(join(scratch(), "remotes.json")));
  hosts.change({ kind: "add", name: "desk", routes: remote.routes });
  if (select) hosts.change({ kind: "select", name: "desk" });
  const check = vi.fn(() => hosts.check());
  const bridge: Pick<
    DesktopRemoteBridge,
    "status" | "check" | "onStatusChanged"
  > = {
    status: async () => hosts.status(),
    check,
    onStatusChanged: hosts.subscribe,
  };
  return { remote, hosts, check, bridge };
}

const passes = (polls: number) =>
  new Promise((resolve) => setTimeout(resolve, polls * everyMs));

describe("a window without a connection", () => {
  it("connects once when a route comes back, without a click", async () => {
    const { remote, hosts, bridge } = await chosen();
    await remote.down(1);
    await hosts.check();
    const { session, show } = windowWith(unavailable);
    cleanups.push(followRoutes(bridge, session, everyMs));
    await passes(4);
    expect(session.retry).not.toHaveBeenCalled();
    await remote.up(1);
    await vi.waitFor(() => expect(session.retry).toHaveBeenCalledTimes(1));
    expect(active(hosts.status())).toBe(1);

    // The host answers and refuses: asking again and again would not help.
    show({ kind: "starting" });
    show(unavailable);
    await passes(6);
    expect(session.retry).toHaveBeenCalledTimes(1);
  });

  it("looks for the route while it waits for the first sign-in", async () => {
    const { hosts, bridge } = await chosen();
    const { session } = windowWith({ kind: "signedOut" });
    cleanups.push(followRoutes(bridge, session, everyMs));
    await vi.waitFor(() => expect(active(hosts.status())).toBe(1));
    expect(session.retry).not.toHaveBeenCalled();
  });

  it("stops when it is connected or closed, and asks nothing for this computer", async () => {
    const { remote, check, bridge } = await chosen();
    await remote.down(1);
    const { session, show } = windowWith(unavailable);
    const stop = followRoutes(bridge, session, everyMs);
    await vi.waitFor(() => expect(check).toHaveBeenCalled());
    show({ kind: "starting" });
    const asked = check.mock.calls.length;
    await passes(4);
    expect(check).toHaveBeenCalledTimes(asked);
    show(unavailable);
    stop();
    await passes(4);
    expect(check).toHaveBeenCalledTimes(asked);

    const local = await chosen(false);
    const here = windowWith(unavailable);
    cleanups.push(followRoutes(local.bridge, here.session, everyMs));
    await passes(4);
    expect(local.check).not.toHaveBeenCalled();
    expect(here.session.retry).not.toHaveBeenCalled();
  });
});
