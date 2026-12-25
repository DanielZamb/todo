import { describe, expect, it } from "@effect/vitest";
import type { RouteReport } from "@todo/client-core";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  DesktopBridge,
  DesktopRemoteBridge,
  RemoteHostsStatus,
} from "../../desktop/bridge.ts";
import { SignIn } from "../session/access.tsx";
import { ChooseHostPage, HostAccess } from "../session/host-access.tsx";
import { createDesktopSession } from "../session/session.ts";
import { isPlainLan, RemoveHostDialog } from "./remote-host-warnings.tsx";
import { hostSummary, promoteRoute, routeState } from "./remote-hosts.ts";
import { RemoteHosts } from "./remote-hosts-settings.tsx";
import { RouteBadge, ShellHost } from "./route-badge.tsx";

const checked_at = "2030-01-01T00:00:00Z";
const reachable = (latency_ms: number): RouteReport["check"] => ({
  state: "reachable",
  latency_ms,
  build: "a".repeat(40),
  checked_at,
});
const failed: RouteReport["check"] = {
  state: "failed",
  code: "timeout",
  message: "No answer within 1500 ms.",
  checked_at,
};
const route = (
  position: 1 | 2,
  check: RouteReport["check"],
  active = false,
): RouteReport => ({
  position,
  ...(position === 1
    ? { url: "http://192.168.1.20:4311", kind: "lan", label: "Direct LAN" }
    : {
        url: "https://desk.example-tailnet.ts.net",
        kind: "tailnet",
        label: "Tailscale Serve",
      }),
  active,
  check,
});
const status = (
  routes: readonly RouteReport[],
  selected: string | null = "desk",
): RemoteHostsStatus => ({ selected, remotes: [{ name: "desk", routes }] });

const remote: Pick<DesktopRemoteBridge, "change" | "check"> = {
  change: () => Promise.reject(new Error("not used")),
  check: () => Promise.reject(new Error("not used")),
};
const settings = (value: RemoteHostsStatus, initialAdding = false) =>
  renderToStaticMarkup(
    <RemoteHosts
      remote={remote}
      status={value}
      initialAdding={initialAdding}
    />,
  );

describe("the state of the routes in words", () => {
  it("names the route in use, a ready one, a failed one and one not checked", () => {
    expect(routeState(route(1, reachable(2.34), true))).toEqual({
      tone: "good",
      text: "In use · 2.3 ms",
    });
    expect(routeState(route(2, reachable(41.6)))).toEqual({
      tone: "good",
      text: "Ready · 42 ms",
    });
    expect(routeState(route(1, failed))).toEqual({
      tone: "bad",
      text: "No answer within 1500 ms.",
    });
    expect(routeState(route(1, { state: "untried" }))).toEqual({
      tone: "wait",
      text: "Not checked",
    });
  });

  it("sums up the host in use, and says nothing for this computer", () => {
    const routes = [route(1, failed), route(2, reachable(38), true)];
    expect(hostSummary(status(routes))).toMatchObject({
      name: "desk",
      tone: "good",
      route: "Tailscale Serve",
      latency: "38 ms",
    });
    expect(hostSummary(status([route(1, failed)]))).toMatchObject({
      tone: "bad",
      route: "No route answers",
    });
    expect(
      hostSummary(status([route(1, failed), route(2, { state: "untried" })])),
    ).toMatchObject({ tone: "wait", route: "Looking for a route" });
    expect(hostSummary(status(routes, null))).toBeUndefined();
    expect(hostSummary(undefined)).toBeUndefined();
  });

  it("moves a route before its neighbour", () => {
    const urls = [{ url: "a" }, { url: "b" }, { url: "c" }];
    expect(promoteRoute(urls, 2)).toEqual(["a", "c", "b"]);
    expect(promoteRoute(urls, 0)).toEqual(["a", "b", "c"]);
  });
});

describe("the route badge", () => {
  it("shows Direct LAN or Tailscale Serve, and why the other route is not used", () => {
    const badge = (routes: readonly RouteReport[]) => {
      const host = hostSummary(status(routes));
      return host ? renderToStaticMarkup(<RouteBadge host={host} />) : "";
    };
    const direct = badge([
      route(1, reachable(2), true),
      route(2, reachable(38)),
    ]);
    expect(direct).toContain(
      '<span class="route-badge-kind">Direct LAN</span>',
    );
    const fallback = badge([route(1, failed), route(2, reachable(38), true)]);
    expect(fallback).toContain(
      '<span class="route-badge-kind">Tailscale Serve</span>',
    );
    expect(fallback).toContain(
      "Direct LAN http://192.168.1.20:4311: No answer",
    );
    expect(fallback).toContain('role="status"');
  });

  it("draws nothing for the server on this computer", () => {
    expect(renderToStaticMarkup(<ShellHost bridge={{}} />)).toBe("");
  });
});

describe("the remote hosts in Settings", () => {
  it("lists this computer, each host and its routes in order", () => {
    const html = settings(
      status([route(1, failed), route(2, reachable(38), true)]),
    );
    expect(html.match(/type="radio"/gu)).toHaveLength(2);
    expect(html).toMatch(
      /<input type="radio"[^>]*checked=""[^>]*\/><span class="truncate">desk</u,
    );
    expect(html.indexOf("Direct LAN")).toBeLessThan(
      html.indexOf("Tailscale Serve"),
    );
    expect(html).toContain("In use · 38 ms");
    expect(html).toContain("Check now");
    expect(html).toContain(
      'aria-label="Prefer Tailscale Serve https://desk.example-tailnet.ts.net"',
    );
    expect(html).not.toContain('aria-label="Prefer Direct LAN');
  });

  it("keeps the only route, and checks only the host in use", () => {
    const html = settings(status([route(1, { state: "untried" })], null));
    expect(html).toMatch(
      /<input type="radio"[^>]*checked=""[^>]*\/><span class="truncate">This computer</u,
    );
    expect(html).not.toContain('aria-label="Remove Direct LAN');
    expect(html).not.toContain("Check now");
  });

  it("offers to read a damaged list again, and no other change", () => {
    const damaged = {
      selected: null,
      remotes: [],
      problem: "The stored list of remote hosts is damaged.",
    };
    const html = settings(damaged);
    expect(html).toContain('role="alert"');
    expect(html).toMatch(
      /<button[^>]*data-testid="remote-host-add-open"[^>]*disabled=""/u,
    );
    expect(html).toContain('data-testid="remote-hosts-reload"');
    expect(html).toContain('checked=""');
    // No host is in use until somebody chooses one.
    expect(settings({ ...damaged, stopped: true })).not.toContain('checked=""');
    expect(settings({ selected: null, remotes: [] })).not.toContain(
      "remote-hosts-reload",
    );
  });

  it("says what a plain LAN address does not protect, and prefers an Access Token", () => {
    const html = settings(status([route(1, reachable(2), true)]));
    expect(html).toContain("not encrypted");
    expect(html).toContain("pretends to be the host");
    expect(html).toContain("Access Token");
    expect(settings(status([route(2, reachable(38), true)]))).not.toContain(
      "not encrypted",
    );
    expect(isPlainLan("http://192.168.1.20:4311")).toBe(true);
    for (const address of [
      "https://192.168.1.20",
      "http://127.0.0.1:4311",
      "192.168.1.20",
      "",
    ])
      expect(isPlainLan(address)).toBe(false);
  });

  it("names what goes with a host before it removes it", () => {
    const html = renderToStaticMarkup(
      <RemoveHostDialog name="desk" cancel={() => {}} remove={() => {}} />,
    );
    expect(html).toContain("Remove desk?");
    expect(html).toContain("saved sign-in for desk");
    expect(html).toContain("every draft that was not sent");
    expect(html).toContain("Cancel");
  });

  it("asks for a name, a LAN address and a Tailscale address", () => {
    const html = settings({ selected: null, remotes: [] }, true);
    for (const label of ["Name", "LAN address", "Tailscale Serve address"])
      expect(html).toContain(`>${label}</label>`);
  });
});

describe("the way to another host", () => {
  it("is there while a host does not answer", () => {
    const host = hostSummary(status([route(1, failed)]));
    if (!host) throw new Error();
    const bridge = {
      settings: { openWindow: async () => {} },
    } as unknown as DesktopBridge;
    const html = renderToStaticMarkup(
      <HostAccess bridge={bridge} host={host} />,
    );
    expect(html).toContain("Change host…");
    expect(html).toContain("No answer within 1500 ms.");
  });

  it("is a choice when the stored list cannot be read", () => {
    const html = renderToStaticMarkup(
      <ChooseHostPage
        remote={remote}
        problem="The list is damaged. It is /a/remotes.json."
      />,
    );
    expect(html).toMatch(/role="alert">The list is damaged. It is/u);
    expect(html).toContain("Use this computer</button>");
    expect(html).toContain("Try again</button>");
  });
});

describe("signing in to a remote host", () => {
  const page = (hostName?: string) =>
    renderToStaticMarkup(
      <SignIn
        submit={() => {}}
        {...(hostName && { hostName, host: <p>the route</p> })}
      />,
    );

  it("says which host receives the passphrase", () => {
    expect(page("desk")).toContain("Sign in to your Tasks on desk.");
    expect(page("desk")).toContain("<p>the route</p>");
    expect(page()).toContain("Sign in to your local tasks.");
  });

  it("starts again with the credential of the new host and sends it no old one", async () => {
    let host = "first";
    const asked: string[] = [];
    const encoder = new TextEncoder();
    const bodies = new Map<string, Uint8Array<ArrayBuffer>[]>();
    const bridge: DesktopBridge = {
      endpoint: async () => ({ origin: `http://${host}.invalid`, pin: host }),
      credential: {
        read: async () => `ses_${host}`,
        store: async () => {},
        clear: async () => {
          throw new Error("switching hosts must not clear a credential");
        },
      },
      copyText: async () => {},
      setCompact: async () => {},
      http: {
        async open({ id, path, headers }) {
          const authorization = headers.find(
            ([name]) => name.toLowerCase() === "authorization",
          )?.[1];
          asked.push(`${host} ${path} ${authorization}`);
          const profiles = ["a", "b"].map((name) => ({
            id: `${host}-${name}`,
            name: `${host} ${name}`,
            created_at: checked_at,
            updated_at: checked_at,
            open_task_count: 0,
            inbox_task_count: 0,
          }));
          bodies.set(id, [encoder.encode(JSON.stringify(profiles))]);
          return {
            kind: "response",
            status: 200,
            statusText: "OK",
            headers: [
              ["content-type", "application/json"],
              ["X-Todo-Contract-Major", "1"],
            ],
            streaming: true,
          };
        },
        read: async ({ id }) => bodies.get(id)?.shift() ?? null,
        cancel: async () => {},
      },
    };
    const session = createDesktopSession(bridge);
    try {
      await session.restore();
      expect(JSON.stringify(session.getView())).toContain("first a");
      host = "second";
      const switched = session.switchHost();
      expect(session.getView().kind).toBe("starting");
      await switched;
      expect(JSON.stringify(session.getView())).toContain("second a");
      expect(JSON.stringify(session.getView())).not.toContain("first a");
      const second = asked.filter((line) => line.startsWith("second"));
      expect(second.length).toBeGreaterThan(0);
      for (const line of second) expect(line).toContain("Bearer ses_second");
    } finally {
      session.close();
    }
  });
});
