import { createServer } from "node:http";
import { describe, expect, it } from "@effect/vitest";
import {
  attachRequestBytes,
  createClient,
  type SpanObserver,
} from "@todo/client-core";
import {
  type DesktopBridge,
  type HttpRequest,
  maxChunkBytes,
  maxRequestBytes,
} from "../desktop/bridge.ts";
import { createDesktopHttpHost } from "../desktop/http-host.ts";
import { desktopHttpPipe } from "../desktop/http-pipe.ts";

const origin = "http://127.0.0.1:49157";
const id = "f18b1610-59f3-421a-984a-19edea09aa7d";
const pin = "e311791a-2878-4697-9924-3776ca783f59";
const endpoint = { origin, pin };
const input: HttpRequest = {
  id,
  pin,
  method: "GET",
  path: "/health",
  headers: [],
  body: null,
};
const sendFixture = (body: BodyInit | null, status = 200) =>
  new Response(body, { status, headers: { "X-Todo-Contract-Major": "1" } });

function setup(send: NonNullable<Parameters<typeof desktopHttpPipe>[1]>) {
  const pipe = desktopHttpPipe(() => endpoint, send);
  let opened = 0;
  const bridge: DesktopBridge = {
    endpoint: async () => endpoint,
    credential: {
      read: async () => null,
      store: async () => {},
      clear: async () => {},
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open: (request) => {
        opened++;
        return pipe.open(request);
      },
      read: pipe.read,
      cancel: async (key) => pipe.cancel(key),
    },
  };
  return {
    pipe,
    bridge,
    get opened() {
      return opened;
    },
  };
}

describe("Todo Desktop HTTP pipe", () => {
  it("copies only the response bytes in a Node buffer slice across IPC", async () => {
    const backing = Buffer.alloc(64);
    const slice = backing.subarray(12, 17);
    slice.fill(7);
    const { pipe } = setup(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(slice);
              controller.close();
            },
          }),
        ),
    );
    try {
      await pipe.open(input);
      const chunk = await pipe.read(input);
      expect(chunk && Array.from(chunk)).toEqual([7, 7, 7, 7, 7]);
      expect(chunk?.buffer.byteLength).toBe(slice.byteLength);
      expect(chunk?.buffer).not.toBe(backing.buffer);
      expect(await pipe.read(input)).toBeNull();
    } finally {
      pipe.close();
    }
  });

  it("uses a fresh socket per write and delivers the peer's status, headers and body", async () => {
    const seen: Array<[string | undefined, number | undefined, string]> = [];
    const streamClosed = Promise.withResolvers<void>();
    const peer = createServer(async (request, response) => {
      const socket = request.socket.remotePort;
      let body = "";
      request.setEncoding("utf8");
      for await (const chunk of request) body += chunk;
      expect(request.complete).toBe(true);
      seen.push([request.method, socket, body]);
      if (request.url === "/redirect") {
        response.writeHead(307, { Location: "/again" }).end();
      } else if (request.url === "/mismatch") {
        response.writeHead(421, { "X-Todo-Contract-Major": "1" }).end("421");
      } else if (request.url === "/patches") {
        response.once("close", streamClosed.resolve);
        response.writeHead(200, { "Content-Type": "text/event-stream" });
        response.write("data: fixture\n\n");
      } else {
        response.writeHead(204, { "X-Todo-Contract-Major": "1" }).end();
      }
    });
    await new Promise<void>((resolve, reject) => {
      peer.once("error", reject);
      peer.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = peer.address();
      if (!address || typeof address === "string")
        throw new Error("Expected an owned TCP listener.");
      expect([4310, 14310]).not.toContain(address.port);
      const pipe = desktopHttpPipe(() => ({
        ...endpoint,
        origin: `http://127.0.0.1:${address.port}`,
      }));
      try {
        expect(await pipe.open(input)).toMatchObject({
          kind: "response",
          status: 204,
          streaming: false,
        });
        const write = {
          ...input,
          method: "POST",
          body: new TextEncoder().encode("inert"),
        };
        expect(await pipe.open({ ...write, path: "/mismatch" })).toMatchObject({
          kind: "response",
          status: 421,
          headers: expect.arrayContaining([["x-todo-contract-major", "1"]]),
          streaming: true,
        });
        expect(
          new TextDecoder().decode((await pipe.read(input)) ?? undefined),
        ).toBe("421");
        expect(await pipe.read(input)).toBeNull();
        expect(await pipe.open(write)).toMatchObject({
          kind: "response",
          status: 204,
          streaming: false,
        });
        expect(await pipe.open({ ...write, path: "/redirect" })).toEqual({
          kind: "failed",
        });
        expect(seen.map(([method, , body]) => [method, body])).toEqual([
          ["GET", ""],
          ["POST", "inert"],
          ["POST", "inert"],
          ["POST", "inert"],
        ]);
        expect(new Set(seen.map(([, socket]) => socket)).size).toBe(4);
        expect(await pipe.open({ ...input, path: "/mismatch" })).toMatchObject({
          kind: "response",
          status: 421,
        });
        expect(await pipe.read(input)).toBeInstanceOf(Uint8Array);
        expect(await pipe.read(input)).toBeNull();
        expect(seen).toHaveLength(5);
        expect(seen[4]).toEqual(seen[0]);
        expect(await pipe.open({ ...input, path: "/patches" })).toMatchObject({
          kind: "response",
          status: 200,
          streaming: true,
        });
        expect(
          new TextDecoder().decode((await pipe.read(input)) ?? undefined),
        ).toBe("data: fixture\n\n");
        pipe.cancel(input);
        await streamClosed.promise;
      } finally {
        pipe.close();
      }
    } finally {
      peer.closeAllConnections();
      await new Promise<void>((resolve) => peer.close(() => resolve()));
    }
  });

  it("refuses obsolete pins before a request, read, or cancel reaches the exchange", async () => {
    const target: string[] = [];
    const { pipe } = setup(async (url) => {
      target.push(url.href);
      return sendFixture("current");
    });
    const obsolete = { ...input, pin: "004d510f-a3d0-4d0c-8231-e3086edd305b" };
    await expect(pipe.open(obsolete)).resolves.toEqual({ kind: "refused" });
    const accepted = await pipe.open(input);
    expect(accepted.kind).toBe("response");
    await expect(pipe.read(obsolete)).rejects.toThrow(
      "Todo response stream is unavailable.",
    );
    pipe.cancel(obsolete);
    expect(
      new TextDecoder().decode((await pipe.read(input)) ?? undefined),
    ).toBe("current");
    expect(await pipe.read(input)).toBeNull();
    expect(target).toEqual([`${origin}/health`]);
  });
  it("rejects absolute, network-relative and ambiguous paths before sending", async () => {
    const requests: string[] = [];
    const { pipe } = setup(async (target) => {
      requests.push(String(target));
      return sendFixture(null, 204);
    });
    for (const path of [
      `${origin}/health`,
      "//127.0.0.1:49157/health",
      "/\\elsewhere",
      "/a/../health",
      "/health#fragment",
      "/health\n",
      "/health ",
    ])
      expect(await pipe.open({ ...input, path })).toEqual({ kind: "refused" });
    expect((await pipe.open(input)).kind).toBe("response");
    expect(requests).toEqual([`${origin}/health`]);
  });

  it("bounds request headers and never forwards Origin or credential side channels", async () => {
    const calls: Array<{ authorization: string | null; trace: string | null }> =
      [];
    const { pipe } = setup(async (_target, options) => {
      const headers = new Headers(options?.headers);
      calls.push({
        authorization: headers.get("Authorization"),
        trace: headers.get("X-Todo-Trace"),
      });
      return sendFixture(null, 204);
    });
    for (const headers of [
      [["Origin", "https://example.invalid"]],
      [["Cookie", "owner=probe"]],
      [["Host", "example.invalid"]],
      [["Content-Length", "123"]],
      [
        ["Authorization", "Bearer x"],
        ["authorization", "Bearer y"],
      ],
      [["Authorization", "x".repeat(32 * 1024)]],
      [["Authorization", "a\rb"]],
    ])
      expect(await pipe.open({ ...input, headers })).toEqual({
        kind: "refused",
      });
    expect(
      (
        await pipe.open({
          ...input,
          headers: [
            ["Authorization", "Bearer isolated"],
            ["X-Todo-Trace", id],
          ],
        })
      ).kind,
    ).toBe("response");
    expect(calls).toEqual([{ authorization: "Bearer isolated", trace: id }]);
  });

  it("refuses redirects and never follows a controlled target", async () => {
    const calls: string[] = [];
    const { pipe } = setup(async (_target, options) => {
      calls.push(options?.redirect ?? "automatic");
      if (options?.redirect === "error") throw new TypeError("redirect");
      return sendFixture("Unexpected destination");
    });
    await expect(pipe.open(input)).resolves.toEqual({ kind: "failed" });
    expect(calls).toEqual(["error"]);
  });

  it("lets main derive Content-Length from the forwarded write bytes", async () => {
    const calls: Array<{ length: string | null; body: string }> = [];
    const { bridge } = setup(async (_url, init) => {
      if (!(init?.body instanceof ArrayBuffer))
        throw new Error("Missing write bytes");
      calls.push({
        length: new Headers(init.headers).get("Content-Length"),
        body: new TextDecoder().decode(init.body),
      });
      return sendFixture(null, 204);
    });
    const host = createDesktopHttpHost(bridge, endpoint);
    await expect(
      host(
        new Request(`${origin}/profiles/work/tasks/draft`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": "999",
          },
          body: '{"title":"Changed"}',
        }),
      ),
    ).resolves.toHaveProperty("status", 204);
    expect(calls).toEqual([{ length: null, body: '{"title":"Changed"}' }]);
  });

  it("cancels the main request and response reader while a chunk is pending", async () => {
    const reading = Promise.withResolvers<void>();
    let cancelledReader = false;
    let cancelledRequest = false;
    const { bridge } = setup(async (_target, options) => {
      options?.signal?.addEventListener(
        "abort",
        () => {
          cancelledRequest = true;
        },
        { once: true },
      );
      return sendFixture(
        new ReadableStream({
          pull() {
            reading.resolve();
            return new Promise<void>(() => {});
          },
          cancel() {
            cancelledReader = true;
          },
        }),
      );
    });
    const signal = new AbortController();
    const http = createDesktopHttpHost(bridge, endpoint);
    const response = await http(
      new Request(`${origin}/profiles/work/patches`, { signal: signal.signal }),
    );
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Missing response body");
    const result = reader.read();
    await reading.promise;
    signal.abort(new Error("cancelled controlled Patch stream"));
    await expect(result).rejects.toThrow("cancelled controlled Patch stream");
    expect(cancelledRequest).toBe(true);
    expect(cancelledReader).toBe(true);
  });

  it("streams a response larger than the request limit with bounded individual chunks", async () => {
    let remaining = 35;
    const megabyte = 1024 * 1024;
    const { bridge } = setup(async () =>
      sendFixture(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (remaining === 0) controller.close();
            else {
              controller.enqueue(new Uint8Array(megabyte).fill(remaining));
              remaining--;
            }
          },
        }),
      ),
    );
    const samples: unknown[] = [];
    const observer: SpanObserver = (sample, trace) => {
      samples.push({
        stage: sample.stage,
        outcome: sample.outcome,
        trace: trace?.trace_id,
      });
    };
    const http = createDesktopHttpHost(bridge, endpoint, observer);
    const response = await http(
      new Request(`${origin}/profiles/work/patches`, {
        headers: { "X-Todo-Trace": id },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Todo-Contract-Major")).toBe("1");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Missing response stream");
    const output = [];
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      output.push([part.value.byteLength, part.value[0]]);
    }
    expect(output).toHaveLength(560);
    expect(output[0]).toEqual([maxChunkBytes, 35]);
    expect(output.at(-1)).toEqual([maxChunkBytes, 1]);
    expect(samples).toHaveLength(562);
    expect(samples[0]).toEqual({
      stage: "ipc",
      outcome: "completed",
      trace: id,
    });
  });

  it("keeps a replacement request alive after a cancelled request with the same id settles", async () => {
    const first = Promise.withResolvers<Response>();
    let calls = 0;
    const { pipe } = setup(async () => {
      if (++calls === 1) return first.promise;
      return sendFixture("replacement");
    });
    const pending = pipe.open(input);
    pipe.cancel(input);
    expect((await pipe.open(input)).kind).toBe("response");
    first.reject(new Error("cancelled first connection"));
    expect(await pending).toEqual({ kind: "failed" });
    expect(
      new TextDecoder().decode((await pipe.read(input)) ?? undefined),
    ).toBe("replacement");
    expect(await pipe.read(input)).toBeNull();
  });

  it("returns a distinctly local 413 before dispatch and preserves request_too_large in client-core", async () => {
    const fixture = setup(async () => sendFixture(null, 204));
    const host = createDesktopHttpHost(fixture.bridge, endpoint);
    const tooLarge = () => new Uint8Array(maxRequestBytes + 1);
    const reply = await host(
      new Request(`${origin}/auth/sessions`, {
        method: "POST",
        body: tooLarge(),
      }),
    );
    expect(reply.status).toBe(413);
    expect(reply.headers.get("X-Todo-Local-Admission")).toBe("desktop-ipc");
    expect(reply.headers.get("X-Todo-Contract-Major")).toBeNull();
    const client = createClient({
      baseUrl: origin,
      http: (request) =>
        host(
          new Request(request.url, {
            method: request.method,
            headers: request.headers,
            signal: request.signal,
            body: tooLarge(),
          }),
        ),
    });
    await expect(
      client.setScope({ credential: null, profile: null }).request((api) =>
        api.signIn.signIn({
          payload: { passphrase: "controlled schema value" },
        }),
      ),
    ).rejects.toMatchObject({ code: "request_too_large", exitCode: 1 });
    expect(fixture.opened).toBe(0);
  });

  it("dispatches attached JSON writes to bridge.http.open synchronously before awaiting microtasks", () => {
    let opened = 0;
    const pipe = desktopHttpPipe(
      () => endpoint,
      async () => sendFixture(null, 204),
    );
    const bridge: DesktopBridge = {
      endpoint: async () => endpoint,
      credential: {
        read: async () => null,
        store: async () => {},
        clear: async () => {},
      },
      copyText: async () => {},
      setCompact: async () => {},
      http: {
        open: (req) => {
          opened++;
          return pipe.open(req);
        },
        read: pipe.read,
        cancel: async (key) => pipe.cancel(key),
      },
    };
    const host = createDesktopHttpHost(bridge, endpoint);
    const bytes = new TextEncoder().encode('{"title":"Sync"}');
    const request = new Request(`${origin}/profiles/work/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: bytes,
    });
    attachRequestBytes(request, bytes);
    const pending = host(request);
    expect(opened).toBe(1);
    return pending.then((reply) => {
      expect(reply.status).toBe(204);
      pipe.close();
    });
  });

  it("delivers bounded JSON responses inline in a single IPC open without calling httpRead", async () => {
    const payload = JSON.stringify({
      service: "todo-server",
      contract:
        "0000000000000000000000000000000000000000000000000000000000000000",
      build: "dev",
      contract_major: 1,
    });
    const payloadBytes = new TextEncoder().encode(payload);
    const pipe = desktopHttpPipe(
      () => endpoint,
      async () =>
        new Response(payloadBytes, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": String(payloadBytes.byteLength),
            "X-Todo-Contract-Major": "1",
          },
        }),
    );
    let opens = 0;
    let reads = 0;
    const bridge: DesktopBridge = {
      endpoint: async () => endpoint,
      credential: {
        read: async () => null,
        store: async () => {},
        clear: async () => {},
      },
      copyText: async () => {},
      setCompact: async () => {},
      http: {
        open: (request) => {
          opens++;
          return pipe.open(request);
        },
        read: (request) => {
          reads++;
          return pipe.read(request);
        },
        cancel: async (key) => pipe.cancel(key),
      },
    };
    try {
      const host = createDesktopHttpHost(bridge, endpoint);
      const client = createClient({ baseUrl: origin, http: host });
      const result = await client
        .setScope({ credential: null, profile: null })
        .request((api) => api.system.health());
      expect(result.build).toBe("dev");
      expect(opens).toBe(1);
      expect(reads).toBe(0);

      // Direct pipe.open returns inline body with streaming: false.
      const directReply = await pipe.open({ ...input, inline: true });
      expect(directReply).toMatchObject({
        kind: "response",
        status: 200,
        streaming: false,
      });
      if (directReply.kind === "response") {
        expect(new TextDecoder().decode(directReply.body)).toBe(payload);
      }
    } finally {
      pipe.close();
    }
  });

  it("falls back to streaming when Content-Length exceeds maxChunkBytes, is missing, overflows, or Accept is SSE", async () => {
    const oversized = new Uint8Array(maxChunkBytes + 8).fill(65);
    let mode: "oversized-header" | "missing-length" | "overflow" | "sse" =
      "oversized-header";
    const pipe = desktopHttpPipe(
      () => endpoint,
      async () => {
        if (mode === "oversized-header") {
          return new Response(oversized, {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Content-Length": String(oversized.byteLength),
            },
          });
        }
        if (mode === "missing-length") {
          return new Response('{"ok":true}', {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (mode === "overflow") {
          return new Response(
            new ReadableStream<Uint8Array>({
              start(c) {
                c.enqueue(oversized);
                c.close();
              },
            }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "Content-Length": "16",
              },
            },
          );
        }
        return new Response("data: ok\n\n", {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream",
            "Content-Length": "10",
          },
        });
      },
    );
    try {
      const r1 = await pipe.open({ ...input, inline: true });
      expect(r1).toMatchObject({ kind: "response", streaming: true });
      pipe.cancel(input);

      mode = "missing-length";
      const r2 = await pipe.open({ ...input, inline: true });
      expect(r2).toMatchObject({ kind: "response", streaming: true });
      pipe.cancel(input);

      mode = "overflow";
      const r3 = await pipe.open({ ...input, inline: true });
      expect(r3).toMatchObject({ kind: "response", streaming: true });
      const chunk1 = await pipe.read(input);
      const chunk2 = await pipe.read(input);
      expect(chunk1?.byteLength).toBe(maxChunkBytes);
      expect(chunk2?.byteLength).toBe(8);
      expect(await pipe.read(input)).toBeNull();

      mode = "sse";
      const readsBefore = await (async () => {
        let reads = 0;
        const bridge: DesktopBridge = {
          endpoint: async () => endpoint,
          credential: {
            read: async () => null,
            store: async () => {},
            clear: async () => {},
          },
          copyText: async () => {},
          setCompact: async () => {},
          http: {
            open: (req) => pipe.open(req),
            read: (req) => {
              reads++;
              return pipe.read(req);
            },
            cancel: async (key) => pipe.cancel(key),
          },
        };
        const host = createDesktopHttpHost(bridge, endpoint);
        const resp = await host(
          new Request(`${origin}/profiles/work/patches`, {
            headers: { Accept: "text/event-stream" },
          }),
        );
        await resp.text();
        return reads;
      })();
      expect(readsBefore).toBeGreaterThanOrEqual(2);
    } finally {
      pipe.close();
    }
  });
});
