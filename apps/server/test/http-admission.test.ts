import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { withContractMajor } from "@todo/contract";
import { Effect } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";
import { serverConfig } from "../src/config.ts";
import { admitRequest } from "../src/http/admission.ts";
import { boundedBody } from "../src/http/body.ts";
import { taskFilterClock } from "../src/http/task-query.ts";

function nativeRequest(path: string, headers: Record<string, string> = {}) {
  return new Request(`http://127.0.0.1${path}`, {
    headers: { host: "localhost:49231", ...headers },
  });
}

describe("application HTTP admission", () => {
  const handler = HttpEffect.toWebHandler(
    Effect.succeed(HttpServerResponse.text("dispatched")).pipe(
      admitRequest(new Set(["alias.example"])),
    ),
    withContractMajor,
  );

  it("checks Host, Origin, browser fetch site and media before dispatch", async () => {
    for (const [headers, status, code] of [
      [{ host: "[::1].outside.example" }, 403, "forbidden_host"],
      [{ origin: "null" }, 403, "forbidden_origin"],
      [{ "sec-fetch-site": "same-origin" }, 403, "forbidden_origin"],
      [
        { "content-length": "1", "content-type": "text/plain" },
        415,
        "unsupported_media_type",
      ],
    ] as const) {
      const reply = await handler(nativeRequest("/health?unknown=1", headers));
      expect(reply.status).toBe(status);
      expect(reply.headers.get("x-todo-contract-major")).toBe("1");
      expect(await reply.json()).toMatchObject({ code });
    }
    const reply = await handler(
      nativeRequest("/health", {
        host: "ALIAS.EXAMPLE",
        "sec-fetch-site": "none",
      }),
    );
    expect(await reply.text()).toBe("dispatched");

    const loopbackOnly = HttpEffect.toWebHandler(
      Effect.succeed(HttpServerResponse.text("dispatched")).pipe(
        admitRequest(new Set()),
      ),
      withContractMajor,
    );
    for (const headers of [
      { host: "ALIAS.EXAMPLE", "sec-fetch-site": "none" },
      { host: "localhost:49231", "x-forwarded-for": "127.0.0.1" },
      { host: "localhost:49231", "x-forwarded-host": "localhost" },
      { host: "localhost:49231", "x-forwarded-proto": "https" },
      { host: "localhost:49231", forwarded: "for=127.0.0.1" },
    ]) {
      const blocked = await loopbackOnly(
        nativeRequest("/diagnostics/profiler/runs", headers),
      );
      expect(blocked.status).toBe(403);
      expect(blocked.headers.get("x-todo-contract-major")).toBe("1");
      expect(await blocked.json()).toMatchObject({
        code:
          "host" in headers && headers.host === "ALIAS.EXAMPLE"
            ? "forbidden_host"
            : "forbidden_proxy",
      });
    }

    const profilerDirect = await loopbackOnly(
      nativeRequest("/diagnostics/profiler/runs", { "sec-fetch-site": "none" }),
    );
    expect(profilerDirect.status).toBe(200);
    expect(await profilerDirect.text()).toBe("dispatched");
  });

  it("has no profiler while other hosts are allowed, whatever Host the caller writes", async () => {
    // Behind netsh portproxy a LAN caller who writes Host: localhost sends exactly what a local program sends.
    for (const allowed of [["192.168.1.20"], ["*.office.example"], ["::1"]]) {
      const forwarded = HttpEffect.toWebHandler(
        Effect.succeed(HttpServerResponse.text("dispatched")).pipe(
          admitRequest(new Set(allowed)),
        ),
        withContractMajor,
      );
      for (const host of [
        "localhost",
        "localhost:4311",
        "127.0.0.1:4311",
        "[::1]:4311",
        "192.168.1.20:4311",
        "outside.example",
      ])
        for (const path of [
          "/diagnostics/profiler",
          "/diagnostics/profiler/runs",
          "/diagnostics/profiler/ingest",
          "/diagnostics/profiler/compare?before=a&after=b",
        ]) {
          const reply = await forwarded(nativeRequest(path, { host }));
          expect(reply.status, `${host} ${path}`).toBe(403);
          expect(await reply.json()).toEqual({
            _tag: "Forbidden",
            exit_code: 3,
            exit_meaning: "not found or auth missing",
            generated_at: expect.any(String),
            code: "profiler_disabled",
            message:
              "The profiler is off while TODO_ALLOWED_HOSTS is set: through a port forwarder, another computer looks like a loopback caller. Restart todo-server without TODO_ALLOWED_HOSTS to use the profiler.",
          });
        }
      const reply = await forwarded(
        nativeRequest("/diagnostics", { host: "localhost" }),
      );
      expect(await reply.text()).toBe("dispatched");
    }
  });

  it("matches the Host that a LAN client or Tailscale Serve sends", async () => {
    const { allowedHosts } = serverConfig({
      TODO_DB: "/tmp/hosts.db",
      TODO_ALLOWED_HOSTS:
        "192.168.1.20:4311, https://host.example-tailnet.ts.net, *.office.example, fd7a:115c:a1e0::1",
    });
    const remote = HttpEffect.toWebHandler(
      Effect.succeed(HttpServerResponse.text("dispatched")).pipe(
        admitRequest(allowedHosts),
      ),
      withContractMajor,
    );
    const status = async (host: string, path = "/health") =>
      (await remote(nativeRequest(path, { host }))).status;
    for (const host of [
      "192.168.1.20",
      "192.168.1.20:4311",
      // A forwarder on the host may listen on another port than the server.
      "192.168.1.20:8080",
      "host.example-tailnet.ts.net",
      "Host.Example-Tailnet.ts.net:443",
      "host.example-tailnet.ts.net.",
      "desk.office.example",
      "a.desk.office.example:4311",
      "[fd7a:115c:a1e0::1]:4311",
      "[FD7A:115C:A1E0:0:0:0:0:1]",
      "127.0.0.1:4311",
    ]) {
      expect(await status(host), host).toBe(200);
      if (!host.startsWith("127."))
        expect(await status(host, "/diagnostics/profiler/runs"), host).toBe(
          403,
        );
    }
    for (const host of [
      "",
      "192.168.1.21:4311",
      "192.168.1.200",
      "1.192.168.1.20",
      "host.example-tailnet.ts.net.outside.example",
      "other.example-tailnet.ts.net",
      "office.example",
      "desk-office.example",
      "*.office.example",
      "host.example-tailnet.ts.net:443:1",
      "[fd7a:115c:a1e0::2]",
      "[::zz]",
    ])
      expect(await status(host), host).toBe(403);
  });

  it("rejects a dependency flag before unknown query names, with the literal c15 bodies", async () => {
    const path = "/profiles/work/tasks";
    const [invalidFlag, unknown, blankTag] = await Promise.all([
      handler(nativeRequest(`${path}?ready=true&ready=false&other=value`)),
      handler(nativeRequest(`${path}?other=value&extra=yes`)),
      handler(nativeRequest(`${path}?tag=%20`)),
    ]);
    for (const reply of [invalidFlag, unknown, blankTag])
      expect(reply.status).toBe(400);
    expect(await invalidFlag.json()).toEqual({
      generated_at: expect.any(String),
      code: "invalid_args",
      message:
        "ready accepts true only. Use --blocked or --status for another set of Tasks.",
    });
    expect(await unknown.json()).toEqual({
      generated_at: expect.any(String),
      exit_code: 2,
      exit_meaning: "validation or usage",
      code: "invalid_query",
      message: "Unknown query parameters: other, extra",
    });
    expect(await blankTag.json()).toEqual({
      generated_at: expect.any(String),
      exit_code: 2,
      exit_meaning: "validation or usage",
      code: "invalid_args",
      message: "tag needs a name; leave the parameter out to match every Tag.",
    });
  });

  it("rejects declared oversize before pulling the body", async () => {
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls++;
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const reply = await handler(
      new Request("http://127.0.0.1/health?unknown=1", {
        method: "POST",
        headers: {
          host: "localhost",
          "content-type": "application/json",
          "content-length": "29360129",
        },
        body,
      }),
    );
    expect(reply.status).toBe(413);
    expect(reply.headers.get("x-todo-contract-major")).toBe("1");
    expect(await reply.text()).toBe("");
    expect(pulls).toBe(0);
  });

  it("stops reading at the first over-budget chunk and replays exactly-limit bytes", async () => {
    let consumed = 0;
    let cancelled = false;
    const oversized = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          consumed++;
          if (consumed > 3) throw new Error("Read past overflow");
          controller.enqueue(new Uint8Array(2));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    expect(await boundedBody(oversized, 5)).toBeNull();
    expect(consumed).toBe(3);
    expect(cancelled).toBe(true);

    const exact = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 2));
        controller.enqueue(Uint8Array.of(3, 4, 5));
        controller.close();
      },
    });
    expect(await new Response(await boundedBody(exact, 5)).bytes()).toEqual(
      Uint8Array.of(1, 2, 3, 4, 5),
    );
  });

  it("copies sliced inputs and coalesces fragmented bytes into owned blocks", async () => {
    const backing = Uint8Array.from({ length: 128 }, (_, index) => index);
    const original = backing.slice();
    const fragmented = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < backing.length; index++) {
          controller.enqueue(backing.subarray(index, index));
          controller.enqueue(backing.subarray(index, index + 1));
        }
        controller.close();
      },
    });
    const replay = await boundedBody(fragmented, 128);
    backing.fill(255);
    const reader = replay?.getReader();
    if (!reader) throw new Error("Expected an admitted body");
    expect(await reader.read()).toEqual({ value: original, done: false });
    expect(await reader.read()).toEqual({ value: undefined, done: true });
  });

  it("validates the documented native database and port configuration", () => {
    expect(serverConfig({}).port).toBe(4311);
    expect(serverConfig({}).database).toMatch(/[/\\]\.todo[/\\]todo\.db$/u);
    expect(
      serverConfig({ TODO_PORT: "0", TODO_DB: "/private/db" }),
    ).toMatchObject({ port: 0, database: resolve("/private/db") });
    for (const port of [
      "",
      " 0",
      "1.5",
      "0x10",
      "65536",
      "-1",
      "4310",
      "14310",
    ]) {
      expect(() => serverConfig({ TODO_PORT: port })).toThrow(
        "TODO_PORT must be a decimal port",
      );
    }
    expect(() => serverConfig({ TODO_DB: "db" })).toThrow(
      "TODO_DB must be absolute",
    );
  });

  it("keeps four-digit Planning days and reads the supplied named zone", () => {
    const now = new Date("0009-01-01T02:00:00.000Z");
    expect(taskFilterClock(now, "UTC")).toEqual({ day: "0009-01-01" });
    expect(taskFilterClock(now, "America/Bogota")).toEqual({
      day: "0008-12-31",
    });
  });
});
