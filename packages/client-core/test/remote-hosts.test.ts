import { describe, expect, it } from "@effect/vitest";
import {
  addRemoteHost,
  addRemoteRoute,
  emptyRemoteHosts,
  findRemoteHost,
  formatRemoteHosts,
  parseRemoteHosts,
  parseRemoteRoute,
  removeRemoteHost,
  removeRemoteRoute,
  reorderRemoteRoutes,
  replaceRemoteHost,
  routeLabel,
  routeProvesHost,
  selectRemoteHost,
} from "../src/index.ts";

const lan = "http://192.168.1.20:4311";
const tailnet = "https://host.example-tailnet.ts.net";

describe("route addresses", () => {
  it.each([
    [lan, lan, "lan", "Direct LAN", false],
    ["http://192.168.1.20:4311/", lan, "lan", "Direct LAN", false],
    [
      "http://10.0.0.4:4311",
      "http://10.0.0.4:4311",
      "lan",
      "Direct LAN",
      false,
    ],
    ["http://172.31.0.4", "http://172.31.0.4", "lan", "Direct LAN", false],
    ["http://DESKTOP:4311", "http://desktop:4311", "lan", "Direct LAN", false],
    [
      "http://desktop.local.:4311",
      "http://desktop.local:4311",
      "lan",
      "Direct LAN",
      false,
    ],
    [
      "http://[fd00::12]:4311",
      "http://[fd00::12]:4311",
      "lan",
      "Direct LAN",
      false,
    ],
    [
      "https://desktop.lan:8443",
      "https://desktop.lan:8443",
      "lan",
      "Direct LAN",
      true,
    ],
    [tailnet, tailnet, "tailnet", "Tailscale Serve", true],
    [`${tailnet}:443/`, tailnet, "tailnet", "Tailscale Serve", true],
    [
      "http://100.101.102.103:4311",
      "http://100.101.102.103:4311",
      "tailnet",
      "Tailscale address",
      false,
    ],
    [
      "http://[fd7a:115c:a1e0::5]:4311",
      "http://[fd7a:115c:a1e0::5]:4311",
      "tailnet",
      "Tailscale address",
      false,
    ],
    [
      "http://127.0.0.1:4400",
      "http://127.0.0.1:4400",
      "loopback",
      "This computer",
      true,
    ],
    [
      "https://todo.example.com",
      "https://todo.example.com",
      "public",
      "Public HTTPS",
      true,
    ],
  ])("reads %s", (input, url, kind, label, proves) => {
    const route = parseRemoteRoute(input);
    expect(route).toEqual({ url, kind });
    expect(routeLabel(route)).toBe(label);
    expect(routeProvesHost(route)).toBe(proves);
  });

  it.each([
    ["", "full address"],
    ["192.168.1.20:4311", "full address"],
    ["ftp://192.168.1.20", "start with http:// or https://"],
    ["http://todo.example.com", "public host needs https://"],
    ["http://8.8.8.8:4311", "public host needs https://"],
    ["http://100.128.0.1:4311", "public host needs https://"],
    ["http://172.32.0.1:4311", "public host needs https://"],
    ["http://192.168.1.20:4311/tasks", "without a path or query"],
    ["http://192.168.1.20:4311/?", "without a path or query"],
    ["http://192.168.1.20:4311/#x", "without a path or query"],
    ["http://0.0.0.0:4311", "name the host"],
    ["http://[::]:4311", "name the host"],
    ["http://bad$name:4311", "host name that is not valid"],
    ["http://192.168.1.20:4310", "port 0, 4310 or 14310"],
    ["http://192.168.1.20:14310", "port 0, 4310 or 14310"],
    ["http://192.168.1.20:0", "port 0, 4310 or 14310"],
  ])("refuses %j", (input, reason) => {
    expect(() => parseRemoteRoute(input)).toThrow(reason);
  });

  it("never repeats a secret that was pasted into an address", () => {
    for (const input of [
      "http://owner:tok_secret@192.168.1.20:4311",
      "http://192.168.1.20:4311/?token=tok_secret",
      "http://192.168.1.20:4311/tok_secret",
      "tok_secret",
      "http://tok_secret.example.com",
    ]) {
      let message = "";
      try {
        parseRemoteRoute(input);
      } catch (error) {
        message = String(error);
      }
      expect(message).not.toBe("");
      expect(message).not.toContain("secret");
    }
  });
});

describe("stored remote hosts", () => {
  const hosts = addRemoteHost(emptyRemoteHosts, "Desk", [lan, tailnet]);

  it("keeps the order, and finds a name in any case", () => {
    expect(findRemoteHost(hosts, "desk")).toEqual({
      name: "Desk",
      routes: [lan, tailnet],
      last_route: null,
      confirmed_host_id: null,
      confirmed_build: null,
    });
    expect(selectRemoteHost(hosts, "DESK").selected).toBe("Desk");
    expect(selectRemoteHost(hosts, null).selected).toBeNull();
  });

  it("adds, moves and removes routes by address or position", () => {
    const third = "http://10.0.0.4:4311";
    const more = addRemoteRoute(hosts, "desk", third, 2);
    expect(findRemoteHost(more, "desk").routes).toEqual([lan, third, tailnet]);
    expect(
      findRemoteHost(addRemoteRoute(hosts, "desk", third), "desk").routes,
    ).toEqual([lan, tailnet, third]);
    expect(
      findRemoteHost(reorderRemoteRoutes(more, "desk", ["3", lan, "2"]), "desk")
        .routes,
    ).toEqual([tailnet, lan, third]);
    expect(
      findRemoteHost(removeRemoteRoute(more, "desk", "2"), "desk").routes,
    ).toEqual([lan, tailnet]);
    for (const order of [["1"], ["1", "1", "2"], ["1", "2", "4"], []])
      expect(() => reorderRemoteRoutes(more, "desk", order)).toThrow();
    for (const position of [0, 4, 1.5])
      expect(() => addRemoteRoute(hosts, "desk", third, position)).toThrow(
        "The position must be from 1 to 3.",
      );
  });

  it("forgets the last route when that route is removed, and keeps the confirmed build", () => {
    const learned = replaceRemoteHost(hosts, {
      ...findRemoteHost(hosts, "desk"),
      last_route: lan,
      confirmed_build: "dev",
    });
    expect(
      findRemoteHost(removeRemoteRoute(learned, "desk", lan), "desk"),
    ).toMatchObject({ last_route: null, confirmed_build: "dev" });
    expect(
      findRemoteHost(reorderRemoteRoutes(learned, "desk", ["2", "1"]), "desk"),
    ).toMatchObject({ last_route: lan });
  });

  it("forgets who the host is once no route is left that can prove it", () => {
    const learned = replaceRemoteHost(hosts, {
      ...findRemoteHost(hosts, "desk"),
      last_route: tailnet,
      confirmed_host_id: "0b0f4b7e-3c1d-4e5f-8a6b-7c8d9e0f1a2b",
      confirmed_build: "dev",
    });
    expect(
      findRemoteHost(removeRemoteRoute(learned, "desk", lan), "desk"),
    ).toMatchObject({
      confirmed_host_id: "0b0f4b7e-3c1d-4e5f-8a6b-7c8d9e0f1a2b",
      confirmed_build: "dev",
    });
    // The host could be replaced from here on, and nothing would ever correct what is stored.
    expect(
      findRemoteHost(removeRemoteRoute(learned, "desk", tailnet), "desk"),
    ).toEqual({
      name: "Desk",
      routes: [lan],
      last_route: null,
      confirmed_host_id: null,
      confirmed_build: null,
    });
  });

  it("refuses names and routes that would be ambiguous", () => {
    for (const name of [
      "",
      "local",
      "LOCAL",
      "a b",
      "../x",
      "-x",
      "a".repeat(65),
    ])
      expect(() => addRemoteHost(emptyRemoteHosts, name, [lan])).toThrow();
    expect(() => addRemoteHost(hosts, "DESK", [lan])).toThrow("exists already");
    expect(() => addRemoteHost(emptyRemoteHosts, "a", [])).toThrow(
      "at least one",
    );
    expect(() =>
      addRemoteHost(emptyRemoteHosts, "a", [lan, `${lan}/`]),
    ).toThrow("more than once");
    expect(() =>
      removeRemoteRoute(addRemoteHost(emptyRemoteHosts, "a", [lan]), "a", lan),
    ).toThrow("only route");
    expect(() => findRemoteHost(emptyRemoteHosts, "a")).toThrow(
      "todo remote add",
    );
    expect(() => findRemoteHost(hosts, "a")).toThrow("Stored: Desk.");
  });

  it("clears the selection when the selected host is removed", () => {
    const selected = selectRemoteHost(hosts, "Desk");
    expect(removeRemoteHost(selected, "desk")).toEqual(emptyRemoteHosts);
  });

  it("reads a list from before hosts had an id, and keeps an id that it has", () => {
    const { confirmed_host_id: _, ...before } = findRemoteHost(hosts, "desk");
    const text = (remote: object) =>
      JSON.stringify({ version: 1, selected: null, remotes: [remote] });
    expect(parseRemoteHosts(text(before)).remotes).toEqual([
      { ...before, confirmed_host_id: null },
    ]);
    const known = {
      ...before,
      confirmed_host_id: "0b0f4b7e-3c1d-4e5f-8a6b-7c8d9e0f1a2b",
    };
    expect(parseRemoteHosts(text(known)).remotes).toEqual([known]);
    expect(
      parseRemoteHosts(formatRemoteHosts(parseRemoteHosts(text(known)))),
    ).toEqual(parseRemoteHosts(text(known)));
  });

  it("reads back what it wrote, and refuses a damaged file", () => {
    const stored = selectRemoteHost(hosts, "Desk");
    expect(parseRemoteHosts(formatRemoteHosts(stored))).toEqual(stored);
    const text = formatRemoteHosts(stored);
    for (const damaged of [
      "",
      "{}",
      text.replace('"version": 1', '"version": 2'),
      text.replace('"selected": "Desk"', '"selected": "Other"'),
      text.replace(lan, "http://todo.example.com"),
      text.replace(tailnet, lan),
    ])
      expect(() => parseRemoteHosts(damaged), damaged).toThrow("is damaged");
  });
});
