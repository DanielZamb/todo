import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { reservedPorts } from "@todo/contract";
import { isAllowedPort, parsePort, serverConfig } from "../src/config.ts";

const portMessage =
  "TODO_PORT must be a decimal port from 0 to 65535, excluding 4310 and 14310.";

describe("server configuration", () => {
  it("excludes reserved candidate 15 ports and validates decimal port ranges", () => {
    for (const port of reservedPorts) {
      expect(isAllowedPort(port), String(port)).toBe(false);
      expect(() => parsePort(String(port)), String(port)).toThrow(portMessage);
    }
    for (const allowed of [0, 4311, 65535]) {
      expect(isAllowedPort(allowed), String(allowed)).toBe(true);
      expect(parsePort(String(allowed))).toBe(allowed);
    }
    for (const invalid of [-1, 65536, 1.5, Number.NaN]) {
      expect(isAllowedPort(invalid), String(invalid)).toBe(false);
    }
    for (const raw of ["", "abc", "-1", "65536", "+4311", " 4311", "4311 "]) {
      expect(() => parsePort(raw), JSON.stringify(raw)).toThrow(portMessage);
    }
  });

  it("parses TODO_PORT, absolute TODO_DB, and normalized TODO_ALLOWED_HOSTS", () => {
    const config = serverConfig({
      TODO_DB: "/tmp/todo-config-test.db",
      TODO_PORT: "4400",
      TODO_ALLOWED_HOSTS: " Example.COM , 127.0.0.1 , ",
    });
    expect(config.database).toBe(resolve("/tmp/todo-config-test.db"));
    expect(config.port).toBe(4400);
    expect([...config.allowedHosts]).toEqual(["example.com", "127.0.0.1"]);

    expect(serverConfig({ TODO_DB: "/tmp/todo-config-default.db" }).port).toBe(
      4311,
    );
    expect(() => serverConfig({ TODO_DB: "relative.db" })).toThrow(
      "TODO_DB must be absolute",
    );
    expect(() =>
      serverConfig({
        TODO_DB: "/tmp/todo-config-reserved.db",
        TODO_PORT: String(reservedPorts[0]),
      }),
    ).toThrow(portMessage);
  });

  it("reads allowed hosts as people copy them", () => {
    const hosts = (TODO_ALLOWED_HOSTS: string) => [
      ...serverConfig({ TODO_DB: "/tmp/hosts.db", TODO_ALLOWED_HOSTS })
        .allowedHosts,
    ];
    expect(
      hosts(
        "https://Host.Example-Tailnet.ts.net/, host.example-tailnet.ts.net.:443, 192.168.1.20:4311, http://192.168.1.20:4311, FAMILY_PC, office.local",
      ),
    ).toEqual([
      "host.example-tailnet.ts.net",
      "192.168.1.20",
      "family_pc",
      "office.local",
    ]);
    // An IPv6 address with or without brackets, a port or its zeros is one address.
    expect(
      hosts(
        "fd7a:115c:a1e0::1, [fd7a:115c:a1e0::1]:4311, fd7a:115c:a1e0:0:0:0:0:1",
      ),
    ).toEqual(["[fd7a:115c:a1e0::1]"]);
    expect(hosts("*.Example-Tailnet.ts.net, *.ts.net")).toEqual([
      "*.example-tailnet.ts.net",
      "*.ts.net",
    ]);
    for (const wrong of [
      "*",
      "*.com",
      "*.168.1.20",
      "host.*.ts.net",
      "*.*.ts.net",
      "ftp://host.example",
      "https://host.example/todo",
      "https://user:pass@host.example",
      "host one",
      "[::1",
      "::zz",
    ]) {
      const refused = () => hosts(`127.0.0.1, ${wrong}`);
      expect(refused, wrong).toThrow("TODO_ALLOWED_HOSTS entry 2 must be");
      expect(refused, wrong).not.toThrow("pass");
    }
  });
});
