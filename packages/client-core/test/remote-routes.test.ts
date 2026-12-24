import { afterEach, describe, expect, it } from "@effect/vitest";
import { ProfileId, TaskId, Version } from "@todo/domain";
import {
  type ConnectionState,
  createClient,
  createRouteLadder,
  type RouteLadderOptions,
  type RouteMemory,
  remoteOrigin,
} from "../src/index.ts";
import { bootstrap, event, patch, patchProfile } from "./patch-wires.ts";

const lan = "http://192.168.1.20:4311";
const tailnet = "https://host.example-tailnet.ts.net";
const buildA = "a".repeat(40);
const buildB = "b".repeat(40);
const secret = "tok_never-shown";

const timings = {
  directTimeoutMs: 60,
  tunnelTimeoutMs: 60,
  graceMs: 25,
  rememberedGraceMs: 10,
  readFreshMs: 40,
  writeFreshMs: 0,
  watchMs: 20,
  stallMs: 20,
  retryMs: 5,
};

const refused = () =>
  Object.assign(new TypeError("connect refused"), { code: "ECONNREFUSED" });
const cut = () =>
  Object.assign(new TypeError("socket closed"), { code: "ECONNRESET" });

type Behavior =
  | "up"
  | "refused"
  | "silent"
  | "gateway"
  | "forbidden"
  | "portal";
type Seen = {
  readonly route: string;
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: string;
};

/** One Todo server behind two addresses, each of which can fail on its own. */
function network(initial: Record<string, Behavior> = {}) {
  const state = new Map<string, Behavior>(Object.entries(initial));
  const builds = new Map<string, string>();
  const delays = new Map<string, number>();
  const seen: Seen[] = [];
  const probes: Array<{ route: string; authorized: boolean }> = [];
  let answer: (
    request: Request,
    route: string,
  ) => Promise<Response> | Response = () => json({ ok: true });
  const http = async (request: Request): Promise<Response> => {
    const { origin, pathname } = new URL(request.url);
    const probing = pathname === "/health";
    if (probing)
      probes.push({
        route: origin,
        authorized: request.headers.has("authorization"),
      });
    const wait = delays.get(origin);
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    switch (state.get(origin) ?? "up") {
      case "refused":
        throw refused();
      case "silent":
        return new Promise((_, reject) =>
          request.signal.addEventListener("abort", () => reject(cut())),
        );
      case "gateway":
        return new Response("bad gateway", { status: 502 });
      case "forbidden":
        return json({ code: "forbidden_host", message: "no" }, 403);
      case "portal":
        return new Response("<html>Sign in</html>", {
          headers: { "content-type": "text/html" },
        });
    }
    if (probing)
      return json({
        service: "todo-server",
        contract: "0",
        build: builds.get(origin) ?? buildA,
        contract_major: 1,
      });
    seen.push({
      route: origin,
      method: request.method,
      path: pathname,
      headers: Object.fromEntries(request.headers),
      body: await request.clone().text(),
    });
    return answer(request, origin);
  };
  return {
    http,
    seen,
    probes,
    delays,
    builds,
    set: (route: string, behavior: Behavior) => state.set(route, behavior),
    answers(next: typeof answer) {
      answer = next;
    },
  };
}

function json(body: unknown, status = 200, major = "1") {
  return Response.json(body, {
    status,
    headers: { "X-Todo-Contract-Major": major },
  });
}

const open: Array<() => void> = [];
afterEach(() => {
  for (const close of open.splice(0)) close();
});

function ladderOver(
  net: ReturnType<typeof network>,
  options: Partial<RouteLadderOptions> = {},
) {
  const ladder = createRouteLadder({
    routes: [lan, tailnet],
    transport: net.http,
    timings,
    ...options,
  });
  open.push(ladder.close);
  return ladder;
}

const write = (ladder: ReturnType<typeof ladderOver>) => {
  const client = createClient({ baseUrl: remoteOrigin, http: ladder.http });
  const scope = client.setScope({
    credential: secret,
    profile: ProfileId.make("work"),
  });
  return scope.request((api, profile) =>
    api.tasks.transition({
      params: { profile, task: TaskId.make("task-1") },
      payload: { action: "complete", from_version: Version.make(7) },
    }),
  );
};

async function until(condition: () => boolean, what: string) {
  for (let turn = 0; turn < 400; turn++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting until ${what}`);
}

describe("choosing a route", () => {
  it("prefers the first route when both answer, whichever is faster", async () => {
    const net = network();
    net.delays.set(lan, 12);
    const ladder = ladderOver(net);
    await expect(ladder.connect()).resolves.toMatchObject({
      route: { url: lan, kind: "lan" },
      health: { build: buildA, contract_major: 1 },
    });
    expect(ladder.diagnostics()).toMatchObject({
      active: lan,
      auth: "none",
      last_change: { from: null, to: lan, reason: "connected" },
      routes: [
        {
          position: 1,
          label: "Direct LAN",
          active: true,
          check: { state: "reachable", build: buildA },
        },
        { position: 2, label: "Tailscale Serve", active: false },
      ],
    });
  });

  it.each([
    ["refused", "unreachable", "Could not connect."],
    ["silent", "timeout", "No answer within"],
    ["gateway", "gateway", "proxy answered HTTP 502"],
    [
      "forbidden",
      "host_not_allowed",
      "192.168.1.20. Add it to TODO_ALLOWED_HOSTS",
    ],
    ["portal", "not_todo", "not a Todo server"],
  ] as const)(
    "goes to the second route when the first is %s",
    async (behavior, code, message) => {
      const net = network({ [lan]: behavior });
      const ladder = ladderOver(net);
      await expect(ladder.connect()).resolves.toMatchObject({
        route: { url: tailnet },
      });
      expect(ladder.diagnostics().routes[0]?.check).toMatchObject({
        state: "failed",
        code,
        message: expect.stringContaining(message),
      });
    },
  );

  it("waits less for a silent first route when the second one worked last time", async () => {
    const net = network({ [lan]: "silent" });
    const slow = { ...timings, directTimeoutMs: 5_000, graceMs: 3_000 };
    const started = performance.now();
    await ladderOver(net, {
      timings: slow,
      memory: { last_route: tailnet, confirmed_build: buildA },
    }).connect();
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("reports every route when asked for a complete check", async () => {
    const net = network();
    net.delays.set(tailnet, 30);
    const ladder = ladderOver(net);
    await ladder.connect({ complete: true });
    expect(ladder.diagnostics()).toMatchObject({
      active: lan,
      routes: [
        { check: { state: "reachable" } },
        { check: { state: "reachable" } },
      ],
    });
  });

  it("names every failure when no route answers", async () => {
    const net = network({ [lan]: "refused", [tailnet]: "gateway" });
    const failure = await ladderOver(net)
      .connect()
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "server_required", exitCode: 1 });
    expect(String(failure)).toContain(`Direct LAN ${lan}: Could not connect.`);
    expect(String(failure)).toContain(`Tailscale Serve ${tailnet}: The proxy`);
  });

  it("refuses another contract major by its own code", async () => {
    const net = network({ [lan]: "refused" });
    const ladder = ladderOver(net, {
      transport: async (request) =>
        request.url.startsWith(tailnet)
          ? json(
              { service: "todo-server", build: buildA, contract_major: 2 },
              200,
              "2",
            )
          : net.http(request),
    });
    await expect(ladder.connect()).rejects.toMatchObject({
      code: "incompatible_contract",
    });
    expect(ladder.diagnostics().routes[1]?.check).toMatchObject({
      code: "incompatible_contract",
    });
  });

  it("never sends the credential with a probe", async () => {
    const net = network({ [lan]: "refused" });
    net.answers(() => json({}, 404));
    await write(ladderOver(net)).catch(() => {});
    expect(net.probes.length).toBeGreaterThan(1);
    expect(net.probes.some(({ authorized }) => authorized)).toBe(false);
  });
});

describe("telling the host from a stranger with the same LAN address", () => {
  const memory: RouteMemory = { last_route: lan, confirmed_build: buildA };

  it("does not use a LAN address that reports another build than the HTTPS route", async () => {
    const net = network();
    net.builds.set(lan, buildB);
    const ladder = ladderOver(net, { memory });
    await expect(ladder.connect()).resolves.toMatchObject({
      route: { url: tailnet },
    });
    expect(ladder.diagnostics().routes[0]?.check).toMatchObject({
      state: "failed",
      code: "different_server",
    });
    net.answers(() => json({}, 404));
    await write(ladder).catch(() => {});
    expect(net.seen.map(({ route }) => route)).toEqual([tailnet]);
  });

  it("refuses it too when no HTTPS route can confirm a new build", async () => {
    const net = network({ [tailnet]: "refused" });
    net.builds.set(lan, buildB);
    await expect(ladderOver(net, { memory }).connect()).rejects.toMatchObject({
      code: "server_required",
      message: expect.stringContaining("another build"),
    });
  });

  it("follows an upgraded host as soon as its HTTPS route confirms the new build", async () => {
    const net = network();
    net.builds.set(lan, buildB);
    net.builds.set(tailnet, buildB);
    net.delays.set(tailnet, 30);
    const kept: RouteMemory[] = [];
    const ladder = ladderOver(net, {
      memory,
      remember: (next) => kept.push(next),
    });
    await expect(ladder.connect()).resolves.toMatchObject({
      route: { url: lan },
    });
    expect(ladder.memory()).toEqual({
      last_route: lan,
      confirmed_build: buildB,
    });
    expect(kept.at(-1)).toEqual(ladder.memory());
  });

  it("accepts a LAN address alone when the host has no HTTPS route", async () => {
    const net = network();
    await expect(
      ladderOver(net, {
        routes: [lan],
        memory: { last_route: null, confirmed_build: buildB },
      }).connect(),
    ).resolves.toMatchObject({ route: { url: lan } });
  });
});

describe("the Owner passphrase", () => {
  const signIn = (ladder: ReturnType<typeof ladderOver>) =>
    createClient({ baseUrl: remoteOrigin, http: ladder.http })
      .setScope({ credential: null, profile: null })
      .request((api) =>
        api.signIn.signIn({ payload: { passphrase: "correct horse battery" } }),
      );

  it("goes over HTTPS while everything else stays on the LAN", async () => {
    const net = network();
    net.answers(() => json({}, 404));
    const ladder = ladderOver(net);
    await ladder.connect();
    await signIn(ladder).catch(() => {});
    await write(ladder).catch(() => {});
    expect(net.seen.map(({ route, path }) => [route, path])).toEqual([
      [tailnet, "/auth/sessions"],
      [lan, "/profiles/work/tasks/task-1/transition"],
    ]);
  });

  it("is not sent at all while no HTTPS route answers", async () => {
    const net = network({ [tailnet]: "refused" });
    const ladder = ladderOver(net);
    await ladder.connect();
    await expect(signIn(ladder)).rejects.toMatchObject({
      code: "server_required",
      message: expect.stringContaining("proves which host answers"),
    });
    expect(net.seen).toEqual([]);
  });

  it("may use a plain LAN address when the host has nothing better", async () => {
    const net = network();
    net.answers(() => json({}, 404));
    await signIn(ladderOver(net, { routes: [lan] })).catch(() => {});
    expect(net.seen.map(({ route }) => route)).toEqual([lan]);
  });
});

describe("a write", () => {
  it("goes to the next route unchanged when the first one refused the connection", async () => {
    const net = network();
    net.answers(() => json({}, 404));
    let refuseWrites = true;
    const ladder = ladderOver(net, {
      timings: { ...timings, writeFreshMs: 10_000 },
      transport: async (request, route) => {
        // The route answered a moment ago and is gone now.
        if (refuseWrites && request.method === "POST" && route.url === lan) {
          refuseWrites = false;
          net.set(lan, "refused");
        }
        return net.http(request);
      },
    });
    await ladder.connect();
    await write(ladder).catch(() => {});
    expect(net.seen).toHaveLength(1);
    expect(net.seen[0]).toMatchObject({
      route: tailnet,
      method: "POST",
      path: "/profiles/work/tasks/task-1/transition",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
      },
    });
    expect(JSON.parse(net.seen[0]?.body ?? "")).toEqual({
      action: "complete",
      from_version: 7,
    });
    expect(ladder.diagnostics()).toMatchObject({
      active: tailnet,
      last_change: { from: lan, to: tailnet, reason: "failover" },
    });
  });

  it("is sent once and keeps an unknown outcome when the connection breaks after sending", async () => {
    const net = network();
    net.answers(() => {
      throw cut();
    });
    const ladder = ladderOver(net);
    await ladder.connect();
    await expect(write(ladder)).rejects.toMatchObject({
      code: "write_outcome_unknown",
    });
    expect(net.seen).toHaveLength(1);
  });

  it("keeps an unknown outcome when a proxy answers for the host", async () => {
    const net = network();
    net.answers(() => new Response("bad gateway", { status: 502 }));
    const ladder = ladderOver(net);
    await ladder.connect();
    await expect(write(ladder)).rejects.toMatchObject({
      code: "write_outcome_unknown",
    });
    expect(net.seen).toHaveLength(1);
  });

  it("asks a silent route first, so nothing is lost on it", async () => {
    const net = network();
    net.answers(() => json({}, 404));
    const ladder = ladderOver(net);
    await ladder.connect();
    net.set(lan, "silent");
    await write(ladder).catch(() => {});
    expect(net.seen.map(({ route }) => route)).toEqual([tailnet]);
  });

  it("gives up with an unknown outcome when its route falls silent while it waits", async () => {
    const net = network();
    net.answers((_request, route) => {
      net.set(route, "silent");
      return new Promise(() => {});
    });
    const ladder = ladderOver(net);
    await ladder.connect();
    await expect(write(ladder)).rejects.toMatchObject({
      code: "write_outcome_unknown",
    });
    expect(net.seen).toHaveLength(1);
  });

  it("is refused before it is sent when no route answers", async () => {
    const net = network({ [lan]: "refused", [tailnet]: "refused" });
    await expect(write(ladderOver(net))).rejects.toMatchObject({
      code: "server_required",
      message: expect.stringContaining(
        "Could not reach the Todo server on any",
      ),
    });
    expect(net.seen).toEqual([]);
  });
});

describe("a read", () => {
  it("is repeated on the next route after a broken connection", async () => {
    const net = network();
    net.answers((_request, route) => {
      if (route !== lan) return json({ ok: true });
      net.set(lan, "refused");
      throw cut();
    });
    const ladder = ladderOver(net);
    await ladder.connect();
    const response = await ladder.http(
      new Request(`${remoteOrigin}/auth/session`),
    );
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(net.seen.map(({ route }) => route)).toEqual([lan, tailnet]);
  });

  it("stops after three tries on a route that keeps answering its probe", async () => {
    const net = network();
    net.answers(() => {
      throw cut();
    });
    const ladder = ladderOver(net);
    await expect(
      ladder.http(new Request(`${remoteOrigin}/auth/session`)),
    ).rejects.toMatchObject({ failure: { code: "server_required" } });
    expect(net.seen).toHaveLength(3);
  });
});

describe("diagnostics", () => {
  it("says whether the host took the credential, and never holds it", async () => {
    const net = network();
    net.answers(() => json({ code: "auth_required" }, 401));
    const ladder = ladderOver(net);
    await ladder.connect();
    expect(ladder.diagnostics().auth).toBe("none");
    await write(ladder).catch(() => {});
    expect(ladder.diagnostics().auth).toBe("rejected");
    net.answers(() => json({}, 404));
    await write(ladder).catch(() => {});
    expect(ladder.diagnostics().auth).toBe("accepted");
    expect(
      JSON.stringify([ladder.diagnostics(), ladder.memory()]),
    ).not.toContain(secret);
  });

  it("keeps a transport's own words out of its report", async () => {
    const ladder = ladderOver(network(), {
      transport: async () => {
        throw new Error(`Bearer ${secret}`);
      },
    });
    const failure = await ladder.connect().catch((error: unknown) => error);
    expect(
      `${String(failure)}${JSON.stringify(ladder.diagnostics())}`,
    ).not.toContain(secret);
  });

  it("tells a subscriber about a change, and nothing after it leaves", async () => {
    const net = network();
    const ladder = ladderOver(net);
    let calls = 0;
    const leave = ladder.subscribe(() => {
      calls += 1;
    });
    await ladder.connect();
    expect(calls).toBeGreaterThan(0);
    leave();
    const before = calls;
    net.set(lan, "refused");
    await ladder.check();
    expect(calls).toBe(before);
  });
});

describe("a synced Profile", () => {
  /** Serves the Patch feed as the server does: a Bootstrap, or a comment when the Cursor is known. */
  function feeds(net: ReturnType<typeof network>) {
    const streams: Array<{
      readonly route: string;
      readonly cursor: string | null;
      send: (text: string) => void;
      ended: boolean;
    }> = [];
    net.answers((request, route) => {
      const cursor = request.headers.get("last-event-id");
      const stream = {
        route,
        cursor,
        send: (_text: string) => {},
        ended: false,
      };
      streams.push(stream);
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            stream.send = (text) => controller.enqueue(encoder.encode(text));
            stream.send(
              cursor === null
                ? event("bootstrap", bootstrap, "cut.a+/=")
                : ":\n\n",
            );
          },
          cancel() {
            stream.ended = true;
          },
        }),
        {
          headers: {
            "content-type": "text/event-stream",
            "X-Todo-Contract-Major": "1",
          },
        },
      );
    });
    return streams;
  }

  it("moves to the second route and back with its Cursor, and misses no Patch", async () => {
    const net = network();
    const streams = feeds(net);
    const ladder = ladderOver(net);
    const client = createClient({ baseUrl: remoteOrigin, http: ladder.http });
    const sync = client.syncProfile(
      { profile: patchProfile, credential: secret },
      { reconnectDelayMs: 5 },
    );
    const states: ConnectionState[] = [];
    sync.subscribeConnection(() => states.push(sync.getConnectionState()));
    try {
      await until(() => sync.getSnapshot() !== null, "the Bootstrap arrives");
      expect(streams).toMatchObject([{ route: lan, cursor: null }]);
      const scope = sync.getScope();

      net.set(lan, "silent");
      await until(
        () => streams.length === 2 && sync.getConnectionState() === "connected",
        "the stream resumes on the second route",
      );
      expect(streams[1]).toMatchObject({ route: tailnet, cursor: "cut.a+/=" });
      expect(streams[0]?.ended).toBe(true);
      expect(ladder.diagnostics()).toMatchObject({
        active: tailnet,
        last_change: { reason: "failover" },
      });

      streams[1]?.send(event("patch", patch, "cut.b+/="));
      await until(
        () => sync.getSnapshot()?.cursor === "cut.b+/=",
        "the Patch arrives",
      );

      net.set(lan, "up");
      await until(
        () => streams.length === 3 && sync.getConnectionState() === "connected",
        "the stream returns to the first route",
      );
      expect(streams[2]).toMatchObject({ route: lan, cursor: "cut.b+/=" });
      expect(ladder.diagnostics()).toMatchObject({
        active: lan,
        last_change: { from: tailnet, to: lan, reason: "upgrade" },
      });
      // The same scope, so nothing that was pending under it was dropped.
      expect(sync.getScope()).toBe(scope);
      expect(states).not.toContain("offline");
    } finally {
      sync.stop();
      await sync.done.catch(() => {});
    }
  });

  it("returns by itself after every route was gone", async () => {
    const net = network();
    const streams = feeds(net);
    const ladder = ladderOver(net);
    const client = createClient({ baseUrl: remoteOrigin, http: ladder.http });
    const sync = client.syncProfile(
      { profile: patchProfile, credential: secret },
      { reconnectDelayMs: 5 },
    );
    try {
      await until(() => sync.getSnapshot() !== null, "the Bootstrap arrives");
      net.set(lan, "refused");
      net.set(tailnet, "refused");
      await until(
        () => sync.getConnectionState() === "offline",
        "the loss is noticed",
      );
      expect(ladder.diagnostics().active).toBeNull();
      net.set(tailnet, "up");
      await until(
        () => sync.getConnectionState() === "connected",
        "the host is back",
      );
      expect(streams.at(-1)).toMatchObject({
        route: tailnet,
        cursor: "cut.a+/=",
      });
    } finally {
      sync.stop();
      await sync.done.catch(() => {});
    }
  });
});
