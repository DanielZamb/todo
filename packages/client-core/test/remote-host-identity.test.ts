import { describe, expect, it } from "@effect/vitest";
import {
  emptyRouteMemory,
  type RouteMemory,
  remoteOrigin,
} from "../src/index.ts";
import {
  buildA,
  buildB,
  cut,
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

const desk = "0b0f4b7e-3c1d-4e5f-8a6b-7c8d9e0f1a2b";
const stranger = "9d2c1a55-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
const memory: RouteMemory = {
  last_route: lan,
  confirmed_host_id: desk,
  confirmed_build: buildA,
};

function hosts(initial: Parameters<typeof network>[0] = {}) {
  const net = network(initial);
  net.ids.set(lan, desk);
  net.ids.set(tailnet, desk);
  net.answers(() => json({}, 404));
  return net;
}
const read = (path = "/auth/session") =>
  new Request(`${remoteOrigin}${path}`, {
    headers: { authorization: `Bearer ${secret}` },
  });
const routesOf = (net: ReturnType<typeof network>) =>
  net.seen.map(({ route }) => route);

describe("a LAN address before HTTPS ever confirmed the host", () => {
  it("gets nothing, and the failure says what to do", async () => {
    const net = hosts({ [tailnet]: "refused" });
    const ladder = ladderOver(net);
    await expect(write(ladder)).rejects.toMatchObject({
      code: "server_required",
      message: expect.stringContaining(
        "no HTTPS route has confirmed the host yet, so nothing was sent to it",
      ),
    });
    expect(ladder.diagnostics().routes[0]?.check).toMatchObject({
      state: "failed",
      code: "unconfirmed",
    });
    expect(net.seen).toEqual([]);
    expect(ladder.memory()).toEqual(emptyRouteMemory);
  });

  it("is used as soon as HTTPS confirmed the host once, also in a later run", async () => {
    const net = hosts();
    const first = ladderOver(net);
    await expect(first.connect()).resolves.toMatchObject({
      route: { url: lan },
    });
    expect(first.memory()).toEqual(memory);
    net.set(tailnet, "refused");
    await expect(
      ladderOver(net, { memory: first.memory() }).connect(),
    ).resolves.toMatchObject({ route: { url: lan } });
  });
});

describe("the host id", () => {
  it("tells another computer with the same release from the host", async () => {
    const net = hosts({ [tailnet]: "refused" });
    net.ids.set(lan, stranger);
    const ladder = ladderOver(net, { memory });
    await expect(write(ladder)).rejects.toMatchObject({
      code: "server_required",
      message: expect.stringContaining("another host id"),
    });
    expect(ladder.diagnostics().routes[0]?.check).toMatchObject({
      code: "different_server",
    });
    expect(net.seen).toEqual([]);
  });

  it("keeps the LAN route through an upgrade while HTTPS is down", async () => {
    const net = hosts({ [tailnet]: "refused" });
    net.builds.set(lan, buildB);
    await expect(ladderOver(net, { memory }).connect()).resolves.toMatchObject({
      route: { url: lan },
    });
  });

  it("is wanted when only the build was confirmed, since many computers run one release", async () => {
    const net = hosts({ [tailnet]: "refused" });
    const ladder = ladderOver(net, {
      memory: { ...memory, confirmed_host_id: null },
    });
    await expect(ladder.connect()).rejects.toMatchObject({
      message: expect.stringContaining("only the build of the host"),
    });
  });

  it("is not forgotten when an older server has none, and its build stands in", async () => {
    const net = network();
    net.builds.set(lan, buildB);
    net.builds.set(tailnet, buildB);
    const ladder = ladderOver(net, { memory });
    await expect(ladder.connect({ complete: true })).resolves.toMatchObject({
      route: { url: lan },
    });
    expect(ladder.memory()).toEqual({ ...memory, confirmed_build: buildB });
  });

  it("is learned over HTTPS only", async () => {
    const net = hosts();
    net.ids.set(lan, stranger);
    const ladder = ladderOver(net);
    await expect(ladder.connect()).resolves.toMatchObject({
      route: { url: tailnet },
    });
    expect(ladder.memory().confirmed_host_id).toBe(desk);
  });

  it("needs nothing when the host has no HTTPS route at all", async () => {
    const net = hosts();
    net.ids.set(lan, stranger);
    await expect(
      ladderOver(net, { routes: [lan], memory }).connect(),
    ).resolves.toMatchObject({ route: { url: lan } });
  });
});

describe("how long a LAN address counts as the host", () => {
  const slow = {
    ...timings,
    readFreshMs: 60_000,
    writeFreshMs: 60_000,
    watchMs: 60_000,
    stallMs: 60_000,
  };

  it("asks again after a short time, however long an HTTPS route may go unasked", async () => {
    const net = hosts();
    const ladder = ladderOver(net, {
      memory,
      timings: { ...slow, unprovenFreshMs: 40 },
    });
    await ladder.connect();
    await ladder.http(read());
    expect(routesOf(net)).toEqual([lan]);
    // Another computer takes the address. Only the health answer counts, and not the request just now.
    net.ids.set(lan, stranger);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await ladder.http(read());
    await write(ladder).catch(() => {});
    expect(routesOf(net)).toEqual([lan, tailnet, tailnet]);
  });

  it("is two seconds by default, for reads and writes alike", async () => {
    let clock = 1_000_000;
    const net = hosts();
    const ladder = ladderOver(net, {
      memory,
      timings: { watchMs: 60_000, stallMs: 60_000 },
      now: () => clock,
    });
    await ladder.connect();
    const asked = () => net.probes.filter(({ route }) => route === lan).length;
    const before = asked();
    clock += 1_900;
    await ladder.http(read());
    expect(asked()).toBe(before);
    clock += 200;
    await ladder.http(read());
    expect(asked()).toBe(before + 1);
    clock += 2_100;
    await write(ladder).catch(() => {});
    expect(asked()).toBe(before + 2);
  });

  it.each(["a broken answer", "a stream that ended"])(
    "ends at once after %s",
    async (what) => {
      const net = hosts();
      const ladder = ladderOver(net, {
        memory,
        timings: { ...slow, unprovenFreshMs: 60_000 },
      });
      await ladder.connect();
      net.answers((_request, route) => {
        if (route !== lan) return json({}, 404);
        net.ids.set(lan, stranger);
        if (what === "a broken answer") throw cut();
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(":\n\n"));
              controller.close();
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
      const first = new Request(`${remoteOrigin}/profiles/work/patches`, {
        headers: {
          authorization: `Bearer ${secret}`,
          "last-event-id": "cut.a+/=",
        },
      });
      await ladder
        .http(first)
        .then((response) => response.text())
        .catch(() => {});
      await write(ladder).catch(() => {});
      expect(net.seen.filter(({ route }) => route === lan)).toHaveLength(1);
      expect(net.seen.at(-1)).toMatchObject({ route: tailnet, method: "POST" });
    },
  );
});

describe("a LAN address that refuses the credential", () => {
  const refusal = () => json({ code: "auth_required" }, 401);

  it("is not believed while the host accepts it over HTTPS", async () => {
    const net = hosts();
    net.answers((_request, route) =>
      route === lan ? refusal() : json({ ok: true }),
    );
    const ladder = ladderOver(net, { memory });
    await ladder.connect();
    const response = await ladder.http(read());
    expect(response.status).toBe(200);
    expect(ladder.diagnostics()).toMatchObject({
      auth: "accepted",
      active: tailnet,
    });
    // It passes its check, so only its rest keeps the next request away from it.
    await until(
      () => ladder.diagnostics().routes[0]?.avoided_until !== undefined,
      "the address rests",
    );
    await write(ladder).catch(() => {});
    expect(routesOf(net)).toEqual([lan, tailnet, tailnet, tailnet]);
  });

  it("is believed when the host refuses it over HTTPS too", async () => {
    const net = hosts();
    net.answers(refusal);
    const ladder = ladderOver(net, { memory });
    await ladder.connect();
    expect((await ladder.http(read())).status).toBe(401);
    expect(routesOf(net)).toEqual([lan, tailnet]);
    expect(ladder.diagnostics().auth).toBe("rejected");
  });

  it("shows the credential to no other host that has a certificate too", async () => {
    // The first name led to the host once, and now leads to another one.
    const moved = "https://moved.example-tailnet.ts.net";
    const net = hosts({ [moved]: "refused" });
    net.answers(refusal);
    const ladder = ladderOver(net, {
      memory,
      routes: [lan, moved, tailnet],
    });
    await ladder.connect({ complete: true });
    net.ids.set(moved, stranger);
    net.set(moved, "up");
    expect((await ladder.http(read())).status).toBe(401);
    expect(net.probes.filter(({ route }) => route === moved)).not.toEqual([]);
    expect(net.probes.some(({ authorized }) => authorized)).toBe(false);
    expect(routesOf(net)).toEqual([lan, tailnet]);
  });

  it("asks an HTTPS route who is there before it asks about the credential", async () => {
    const net = hosts({ [tailnet]: "refused" });
    net.answers(refusal);
    const ladder = ladderOver(net, { memory });
    await ladder.connect({ complete: true });
    net.ids.set(tailnet, stranger);
    net.set(tailnet, "up");
    await expect(ladder.http(read())).rejects.toMatchObject({
      message: expect.stringContaining("no HTTPS route answers to confirm"),
    });
    expect(routesOf(net)).toEqual([lan]);
  });

  it("signs nobody out when no HTTPS route can say so", async () => {
    const net = hosts();
    net.answers(refusal);
    const ladder = ladderOver(net, { memory });
    await ladder.connect({ complete: true });
    net.set(tailnet, "refused");
    await expect(write(ladder)).rejects.toMatchObject({
      code: "server_required",
      details: { httpStatus: 401 },
      message: expect.stringContaining("no HTTPS route answers to confirm"),
    });
    expect(ladder.diagnostics().auth).not.toBe("rejected");
  });
});
