import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import {
  createClient,
  emptyRouteMemory,
  type RouteRests,
  remoteOrigin,
} from "../src/index.ts";
import { bootstrap, event, patchProfile } from "./patch-wires.ts";
import {
  buildA,
  cut,
  feeds,
  json,
  ladderOver,
  lan,
  network,
  secret,
  tailnet,
  timings,
  until,
  write,
} from "./route-network.ts";

const memory = { ...emptyRouteMemory, confirmed_build: buildA };
const calm = {
  ...timings,
  readFreshMs: 60_000,
  writeFreshMs: 60_000,
  unprovenFreshMs: 60_000,
  watchMs: 60_000,
  stallMs: 60_000,
};
const read = (path = "/auth/session", headers: HeadersInit = {}) =>
  new Request(`${remoteOrigin}${path}`, { headers });
const routesOf = (net: ReturnType<typeof network>) =>
  net.seen.map(({ route }) => (route === lan ? "lan" : "tailnet"));
const hang = (request: Request) =>
  new Promise<Response>((_, reject) =>
    request.signal.addEventListener("abort", () => reject(cut())),
  );
const pass = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  vi.useRealTimers();
});

/** Its first route passes every check and fails what is asked of it. */
function halfDead(
  failing: (request: Request) => Promise<Response> | Response,
  options: Parameters<typeof ladderOver>[1] = {},
) {
  const net = network();
  net.answers((request, route) =>
    route === lan ? failing(request) : json({ ok: true }),
  );
  return {
    net,
    ladder: ladderOver(net, { memory, timings: calm, ...options }),
  };
}

describe("a route that passes its checks and fails requests", () => {
  it("is asked once by a request, and then the next route is", async () => {
    const { net, ladder } = halfDead(() => {
      throw cut();
    });
    const response = await ladder.http(read());
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(routesOf(net)).toEqual(["lan", "tailnet"]);
    expect(ladder.diagnostics()).toMatchObject({
      active: tailnet,
      last_change: { from: lan, to: tailnet, reason: "failover" },
    });
  });

  it("rests for 60 s after a second failure, and is then used again", async () => {
    let clock = 1_000_000;
    let failing = true;
    const { net, ladder } = halfDead(
      () => {
        if (failing) throw cut();
        return json({ ok: true });
      },
      { now: () => clock },
    );
    await ladder.http(read());
    expect(ladder.diagnostics().routes[0]).not.toHaveProperty("avoided_until");
    await ladder.check();
    expect(ladder.diagnostics().active).toBe(lan);
    await ladder.http(read());
    await until(
      () => ladder.diagnostics().routes[0]?.avoided_until !== undefined,
      "the route rests",
    );
    expect(ladder.diagnostics().routes[0]?.avoided_until).toBe(
      new Date(clock + 60_000).toISOString(),
    );
    failing = false;
    await ladder.check();
    await ladder.http(read());
    expect(ladder.diagnostics().active).toBe(tailnet);
    expect(routesOf(net)).toEqual([
      "lan",
      "tailnet",
      "lan",
      "tailnet",
      "tailnet",
    ]);
    clock += 60_001;
    await ladder.check();
    await ladder.http(read());
    expect(routesOf(net).at(-1)).toBe("lan");
    expect(ladder.diagnostics()).toMatchObject({
      active: lan,
      last_change: { reason: "upgrade" },
    });
  });

  it("rests at once when a request runs out of its 15 s, and the read is repeated", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { net, ladder } = halfDead(hang);
    let answered = false;
    const asked = ladder.http(read()).then((response) => {
      answered = true;
      return response.json();
    });
    await vi.advanceTimersByTimeAsync(14_900);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await expect(asked).resolves.toEqual({ ok: true });
    expect(routesOf(net)).toEqual(["lan", "tailnet"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ladder.diagnostics().routes[0]).toHaveProperty("avoided_until");
  });

  it("gives a write that ran out of time an unknown outcome, and never repeats it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { net, ladder } = halfDead(hang);
    const sent = write(ladder).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(15_100);
    expect(await sent).toMatchObject({ code: "write_outcome_unknown" });
    expect(routesOf(net)).toEqual(["lan"]);
    // The next command does not lose 15 s as well.
    await ladder.http(read());
    expect(routesOf(net)).toEqual(["lan", "tailnet"]);
  });

  it("allows an import and a restore two minutes, and an upload its size", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { ladder } = halfDead(hang);
    await ladder.connect();
    const ended = new Map<string, number>();
    const send = (path: string, size: number) => {
      const started = performance.now();
      void ladder
        .http(
          new Request(`${remoteOrigin}${path}`, {
            method: "POST",
            body: new Uint8Array(size),
          }),
        )
        .catch(() => ended.set(path, performance.now() - started));
    };
    send("/profiles/work/tasks", 2);
    send("/profiles/work/import", 2);
    send("/snapshots/restore", 2);
    send("/profiles/work/tasks/t/attachments", 6_400_000);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(Object.fromEntries(ended)).toEqual({
      "/profiles/work/tasks": expect.closeTo(15_000, -2),
      "/profiles/work/import": expect.closeTo(120_000, -2),
      "/snapshots/restore": expect.closeTo(120_000, -2),
      "/profiles/work/tasks/t/attachments": expect.closeTo(115_000, -2),
    });
  });

  it("is used all the same when no other route can be", async () => {
    let failures = 2;
    const { net, ladder } = halfDead(() => {
      failures -= 1;
      if (failures >= 0) throw cut();
      return json({ ok: true });
    });
    net.set(tailnet, "refused");
    const response = await ladder.http(read());
    expect(response.status).toBe(200);
    expect(routesOf(net)).toEqual(["lan", "lan", "lan"]);
  });

  it("stops resting when its check fails, so an outage ends as soon as it is over", async () => {
    const stored: RouteRests[] = [];
    const { net, ladder } = halfDead(
      () => {
        throw cut();
      },
      {
        rests: { [lan]: { strikes: 1, struck_at: Date.now(), until: 0 } },
        rested: (rests) => stored.push(rests),
      },
    );
    await ladder.http(read());
    await until(
      () => ladder.diagnostics().routes[0]?.avoided_until !== undefined,
      "the route rests",
    );
    net.set(lan, "refused");
    await ladder.check();
    expect(ladder.diagnostics().routes[0]).not.toHaveProperty("avoided_until");
    expect(stored.at(-1)).toEqual({});
    net.set(lan, "up");
    net.answers(() => json({ ok: true }));
    await ladder.check();
    expect(ladder.diagnostics().active).toBe(lan);
  });

  it("starts last in a later run, for as long as it rests", async () => {
    let kept: RouteRests = {};
    const first = halfDead(
      () => {
        throw cut();
      },
      {
        rests: { [lan]: { strikes: 1, struck_at: Date.now(), until: 0 } },
        rested: (rests) => {
          kept = rests;
        },
      },
    );
    await first.ladder.http(read());
    await until(() => (kept[lan]?.until ?? 0) > 0, "the rest is published");
    const next = halfDead(() => json({ ok: true }), { rests: kept });
    await next.ladder.http(read());
    expect(routesOf(next.net)).toEqual(["tailnet"]);
    const later = halfDead(() => json({ ok: true }), {
      rests: kept,
      now: () => Date.now() + 61_000,
    });
    await later.ladder.http(read());
    expect(routesOf(later.net)).toEqual(["lan"]);
  });

  it("is no reason to use a route that proves nothing for the passphrase", async () => {
    const net = network();
    const second = "https://todo.example.com";
    net.answers((_request, route) => {
      if (route === tailnet) throw refusedCertificate();
      return json({}, 404);
    });
    const ladder = ladderOver(net, {
      memory,
      timings: calm,
      routes: [lan, tailnet, second],
    });
    await ladder.connect();
    await createClient({ baseUrl: remoteOrigin, http: ladder.http })
      .setScope({ credential: null, profile: null })
      .request((api) =>
        api.signIn.signIn({ payload: { passphrase: "correct horse battery" } }),
      )
      .catch(() => {});
    expect(net.seen.map(({ route }) => route)).toEqual([tailnet, second]);
    expect(ladder.diagnostics().active).toBe(lan);
  });
});

/** The handshake failed, so the request never left. */
const refusedCertificate = () =>
  Object.assign(new TypeError("certificate"), { code: "CERT_HAS_EXPIRED" });

describe("an answer that is not from Todo", () => {
  it.each([
    ["a page with status 200", () => new Response("<html>Sign in</html>")],
    ["a 404 of a proxy", () => new Response("none", { status: 404 })],
    ["a 401 of a proxy", () => new Response("none", { status: 401 })],
    ["another contract major", () => json({ ok: true }, 200, "2")],
  ])("is a failure of its route for a read: %s", async (_what, answer) => {
    const { net, ladder } = halfDead(answer);
    const response = await ladder.http(
      read("/auth/session", { authorization: `Bearer ${secret}` }),
    );
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(routesOf(net)).toEqual(["lan", "tailnet"]);
    expect(ladder.diagnostics().auth).toBe("accepted");
  });

  it("leaves the outcome of a write unknown", async () => {
    const { net, ladder } = halfDead(
      () => new Response("<html>Sign in</html>"),
    );
    await expect(write(ladder)).rejects.toMatchObject({
      code: "write_outcome_unknown",
    });
    expect(routesOf(net)).toEqual(["lan"]);
  });

  it("is passed on when a proxy found the request too large", async () => {
    const { net, ladder } = halfDead(
      () => new Response("too large", { status: 413 }),
    );
    const response = await ladder.http(
      new Request(`${remoteOrigin}/profiles/work/tasks`, {
        method: "POST",
        body: "{}",
      }),
    );
    expect(response.status).toBe(413);
    expect(routesOf(net)).toEqual(["lan"]);
  });
});

describe("an ordinary answer", () => {
  const partial = (
    rest: (controller: ReadableStreamDefaultController) => void,
  ) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"ok":'));
          rest(controller);
        },
      }),
      {
        headers: {
          "content-type": "application/json",
          "X-Todo-Contract-Major": "1",
        },
      },
    );

  it.each([
    ["breaks", (c: ReadableStreamDefaultController) => c.error(cut())],
    ["falls silent", () => {}],
  ])("that %s halfway is asked for again elsewhere", async (_what, rest) => {
    const { net, ladder } = halfDead(() => partial(rest), {
      timings: { ...calm, silenceMs: 30 },
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const asked = ladder.http(read()).then((response) => response.json());
    await vi.advanceTimersByTimeAsync(15_100);
    await expect(asked).resolves.toEqual({ ok: true });
    expect(routesOf(net)).toEqual(["lan", "tailnet"]);
  });

  it("that is larger than 64 MiB is refused and not asked for again", async () => {
    const block = new Uint8Array(8 * 1024 * 1024);
    const { net, ladder } = halfDead(() =>
      partial((controller) => {
        for (let count = 0; count < 9; count++) controller.enqueue(block);
      }),
    );
    await expect(ladder.http(read())).rejects.toMatchObject({
      failure: {
        code: "invalid_response",
        message: "The answer is larger than 64 MiB.",
      },
    });
    expect(routesOf(net)).toEqual(["lan"]);
  });

  it("of a check may have 64 KiB", async () => {
    const net = network();
    const ladder = ladderOver(net, {
      memory,
      transport: async (request) =>
        request.url.startsWith(lan)
          ? json({ service: "todo-server", padding: "x".repeat(70_000) })
          : net.http(request),
    });
    await expect(ladder.connect()).resolves.toMatchObject({
      route: { url: tailnet },
    });
    expect(ladder.diagnostics().routes[0]?.check).toMatchObject({
      code: "not_todo",
    });
  });
});

describe("a Patch stream before its Bootstrap", () => {
  const headers = {
    "content-type": "text/event-stream",
    "X-Todo-Contract-Major": "1",
  };
  const text = new TextEncoder();
  const wire = text.encode(event("bootstrap", bootstrap, "cut.a+/="));

  type Opening = (controller: ReadableStreamDefaultController) => void;
  const openings: ReadonlyArray<readonly [string, Opening]> = [
    ["stays silent", () => {}],
    ["stops halfway", (controller) => controller.enqueue(wire.slice(0, 200))],
    [
      "breaks halfway",
      (controller) => {
        controller.enqueue(wire.slice(0, 200));
        setTimeout(() => controller.error(cut()), 5);
      },
    ],
    [
      "ends halfway",
      (controller) => {
        controller.enqueue(wire.slice(0, 200));
        controller.close();
      },
    ],
  ];

  it.each(openings)(
    "that %s is replaced by one over the next route, unnoticed by its reader",
    async (_what, start) => {
      const net = network();
      const streams = feeds(net);
      const serve = net.http;
      const ladder = ladderOver(net, {
        memory,
        timings: { ...calm, openingMs: 40 },
        transport: async (request) =>
          request.url.startsWith(`${lan}/profiles`)
            ? new Response(new ReadableStream({ start }), {
                headers,
              })
            : serve(request),
      });
      const client = createClient({ baseUrl: remoteOrigin, http: ladder.http });
      const sync = client.syncProfile(
        { profile: patchProfile, credential: secret },
        { reconnectDelayMs: 5 },
      );
      const states: string[] = [];
      sync.subscribeConnection(() => states.push(sync.getConnectionState()));
      try {
        await until(() => sync.getSnapshot() !== null, "the Bootstrap arrives");
        expect(streams).toMatchObject([{ route: tailnet, cursor: null }]);
        expect(ladder.diagnostics().active).toBe(tailnet);
        expect(states).toEqual([]);
      } finally {
        sync.stop();
        await sync.done.catch(() => {});
      }
    },
  );

  it("has 15 s when there is no other route", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const net = network();
    net.answers(
      () => new Response(new ReadableStream({ start() {} }), { headers }),
    );
    const ladder = ladderOver(net, {
      routes: [lan],
      timings: { ...calm, silenceMs: 15_000 },
    });
    const client = createClient({ baseUrl: remoteOrigin, http: ladder.http });
    const feed = client
      .setScope({ profile: patchProfile, credential: secret })
      .patches();
    let failure: unknown;
    void feed.next().catch((error: unknown) => {
      failure = error;
    });
    await vi.advanceTimersByTimeAsync(14_000);
    expect(net.seen).toHaveLength(1);
    expect(failure).toBeUndefined();
    await vi.advanceTimersByTimeAsync(31_500);
    expect(failure).toMatchObject({ code: "server_required" });
    expect(net.seen).toHaveLength(3);
  });
});

describe("a person's own check", () => {
  it("asks the routes below the one in use too, and the watch does not", async () => {
    const net = network();
    const ladder = ladderOver(net, {
      memory,
      timings: { ...calm, watchMs: 20, stallMs: 20 },
    });
    await ladder.connect({ complete: true });
    net.set(tailnet, "refused");
    const checks = () =>
      ladder.diagnostics().routes.map(({ check }) => check.state);
    net.answers(hang);
    void ladder.http(read()).catch(() => {});
    await pass(80);
    expect(checks()).toEqual(["reachable", "reachable"]);
    await ladder.check();
    expect(checks()).toEqual(["reachable", "failed"]);
  });

  it("reports the route that commands use, although every route is waited for", async () => {
    const net = network({ [lan]: "silent" });
    const memorized = { ...memory, last_route: tailnet };
    const ladder = ladderOver(net, { memory: memorized });
    await expect(ladder.connect({ complete: true })).resolves.toMatchObject({
      route: { url: tailnet },
    });
    // It answers after the wait is over, so a command does not use it either.
    const late = network();
    late.delays.set(lan, 45);
    const other = ladderOver(late, { memory: memorized });
    await expect(other.connect({ complete: true })).resolves.toMatchObject({
      route: { url: tailnet },
    });
    expect(other.diagnostics().routes[0]?.check.state).toBe("reachable");
  });
});
