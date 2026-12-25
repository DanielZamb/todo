import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import {
  addRemoteHost,
  emptyRemoteHosts,
  parseRemoteRoute,
  remoteOrigin,
} from "../src/index.ts";
import { fromGateway, neverSent } from "../src/route-probe.ts";
import {
  buildA,
  buildB,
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

const read = (path = "/auth/session") =>
  new Request(`${remoteOrigin}${path}`, {
    headers: { authorization: `Bearer ${secret}` },
  });
const openStream = (cancel = () => {}) =>
  new Response(new ReadableStream({ start() {}, cancel }), {
    headers: {
      "content-type": "text/event-stream",
      "X-Todo-Contract-Major": "1",
    },
  });
const pass = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  vi.useRealTimers();
});

describe("the addresses of a host", () => {
  it("are at most eight", () => {
    const routes = Array.from(
      { length: 9 },
      (_, index) => `http://10.0.0.${index + 1}:4400`,
    );
    expect(
      addRemoteHost(emptyRemoteHosts, "a", routes.slice(0, 8)).remotes[0]
        ?.routes,
    ).toHaveLength(8);
    expect(() => addRemoteHost(emptyRemoteHosts, "a", routes)).toThrow(
      "at most 8 routes",
    );
  });

  it.each([
    "http://evil-ts.net",
    "http://ts.net",
    "http://192.168.1.20.local.evil.example",
    "http://[2606:4700::1111]:4311",
    "http://172.15.0.1:4311",
    "http://100.63.0.1:4311",
  ])("may not be plain HTTP outside the LAN: %s", (url) => {
    expect(() => parseRemoteRoute(url)).toThrow("public host needs https://");
  });
});

describe("what a failure proves", () => {
  it("is that nothing was sent only when the connection never opened", () => {
    const failure = (code: string, syscall?: string) =>
      Object.assign(new Error("x"), { code, ...(syscall && { syscall }) });
    for (const code of [
      "ETIMEDOUT",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "EHOSTDOWN",
      "ENETDOWN",
    ]) {
      expect(neverSent(failure(code, "connect")), code).toBe(true);
      expect(neverSent(failure(code, "read")), code).toBe(false);
      expect(neverSent(failure(code)), code).toBe(false);
    }
    for (const code of ["ECONNRESET", "EPIPE", "EPROTO", ""])
      expect(neverSent(failure(code, "connect")), code).toBe(false);
  });

  it("is a proxy's fault for 502, 503 and 504 without the contract header", () => {
    for (const status of [502, 503, 504]) {
      expect(fromGateway(new Response("", { status })), `${status}`).toBe(true);
      expect(fromGateway(json({}, status)), `${status}`).toBe(false);
    }
  });
});

describe("a check", () => {
  it.each([
    ["header", 1, "2"],
    ["body", 2, "1"],
  ] as const)(
    "refuses another contract major in the %s alone",
    async (_where, contract_major, header) => {
      const ladder = ladderOver(network(), {
        transport: async () =>
          json(
            {
              service: "todo-server",
              contract: "0",
              build: buildA,
              contract_major,
            },
            200,
            header,
          ),
      });
      await expect(ladder.connect()).rejects.toMatchObject({
        code: "incompatible_contract",
      });
    },
  );

  it("follows no redirect, and neither does a request", async () => {
    const net = network();
    const modes: string[] = [];
    const ladder = ladderOver(net, {
      routes: [lan],
      transport: (request) => {
        modes.push(`${new URL(request.url).pathname} ${request.redirect}`);
        return net.http(request);
      },
    });
    await ladder.http(read());
    expect(modes).toEqual(["/health error", "/auth/session error"]);
  });

  it("of the route in use is made every 10 s while a stream is open", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const net = network();
    net.answers(() => openStream());
    const ladder = ladderOver(net, { timings: {} });
    const checks = () => net.probes.filter(({ route }) => route === lan).length;
    await ladder.http(read("/profiles/work/patches"));
    await vi.advanceTimersByTimeAsync(4_000);
    const before = checks();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(checks()).toBe(before);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(checks()).toBe(before + 1);
  });

  it("that is late once does not end a stream", async () => {
    const net = network();
    let ended = false;
    net.answers(() =>
      openStream(() => {
        ended = true;
      }),
    );
    const ladder = ladderOver(net, {
      routes: [lan],
      timings: { ...timings, watchMs: 10_000, stallMs: 10_000 },
    });
    await ladder.http(read("/profiles/work/patches"));
    net.delays.set(lan, 90);
    const checked = ladder.check();
    await pass(10);
    net.delays.delete(lan);
    await checked;
    expect(ended).toBe(false);
    expect(ladder.diagnostics().active).toBe(lan);
  });
});

describe("the search for a route", () => {
  it("ends when the ladder is closed", async () => {
    const net = network();
    net.delays.set(lan, 15);
    net.delays.set(tailnet, 15);
    const ladder = ladderOver(net);
    const pending = ladder.connect();
    ladder.close();
    await expect(pending).rejects.toThrow("was disconnected");
  });

  it("lets the first answer of a LAN address wait until HTTPS confirmed the host", async () => {
    const net = network();
    net.builds.set(lan, buildB);
    net.delays.set(tailnet, 10);
    const ladder = ladderOver(net, { timings: { ...timings, graceMs: 50 } });
    await expect(ladder.connect()).resolves.toMatchObject({
      route: { url: tailnet },
    });
  });
});

describe("a LAN address that belongs to another host now", () => {
  it("is left before the next request", async () => {
    const net = network();
    net.answers(() => json({}, 404));
    const ladder = ladderOver(net);
    await ladder.connect({ complete: true });
    expect(ladder.diagnostics().active).toBe(lan);
    net.builds.set(lan, buildB);
    await write(ladder).catch(() => {});
    expect(net.seen.map(({ route }) => route)).toEqual([tailnet]);
  });

  it("is not returned to", async () => {
    const net = network({ [lan]: "refused" });
    const ladder = ladderOver(net);
    await ladder.connect();
    net.builds.set(lan, buildB);
    net.set(lan, "up");
    await ladder.check();
    expect(ladder.diagnostics()).toMatchObject({
      active: tailnet,
      routes: [{ check: { code: "different_server" } }, {}],
    });
  });
});

it("moves an open stream when a request had to leave its route", async () => {
  const net = network();
  let ended = false;
  net.answers((request, route) => {
    if (new URL(request.url).pathname.endsWith("/patches"))
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(":\n\n"));
          },
          cancel() {
            ended = true;
          },
        }),
        {
          headers: {
            "content-type": "text/event-stream",
            "X-Todo-Contract-Major": "1",
          },
        },
      );
    if (route === lan) return new Response("<html>", { status: 200 });
    return json({ ok: true });
  });
  const ladder = ladderOver(net, {
    timings: { ...timings, watchMs: 10_000, stallMs: 10_000 },
  });
  await ladder.connect({ complete: true });
  const request = read("/profiles/work/patches");
  request.headers.set("last-event-id", "cut.a+/=");
  const stream = await ladder.http(request);
  const text = stream.text();
  await until(() => net.seen.length === 1, "the stream is open");
  await pass(5);
  await ladder.http(read());
  await expect(text).resolves.toBe(":\n\n");
  expect(ended).toBe(true);
});
