import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { Cursor, STREAM_HEARTBEAT_HEADER } from "@todo/contract";
import { Schema } from "effect";
import { createClient, remoteOrigin } from "../src/index.ts";
import { sseFrames } from "../src/sse-frames.ts";
import {
  bootstrap,
  event,
  patch,
  patchProfile,
  reset,
  splitResponse,
  wideBootstrap,
} from "./patch-wires.ts";
import {
  feeds,
  ladderOver,
  lan,
  network,
  secret,
  tailnet,
} from "./route-network.ts";

const text = new TextEncoder();
const cursor = Schema.decodeUnknownSync(Cursor)("cut.a+/=");
const mebibyte = 1024 * 1024;
const headers = {
  "Content-Type": "text/event-stream",
  "X-Todo-Contract-Major": "1",
};

afterEach(() => {
  vi.useRealTimers();
});

/** One event that never ends, in parts of 64 KiB. */
function endless(first = "event: bootstrap\ndata: ") {
  const part = text.encode("x".repeat(64 * 1024));
  const stream = { sent: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        controller.enqueue(text.encode(first));
      },
      pull(controller) {
        stream.sent += part.byteLength;
        if (stream.sent > 8 * mebibyte)
          controller.error(new Error("The test read far past the limit."));
        else controller.enqueue(part);
      },
      cancel() {
        stream.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, response: () => new Response(body, { headers }) };
}

describe("a synced Profile whose server starts it again and again", () => {
  /** When each stream was opened, in steps of 250 ms from the one before. */
  async function waits(answer: (cursor: string | null) => string | null) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const opened: number[] = [];
    const client = createClient({
      baseUrl: "http://fixture.invalid",
      http: async (request) => {
        opened.push(performance.now());
        // Without a wait between them the streams never stop, and neither would this test.
        if (opened.length > 100) sync.stop();
        const wire = answer(request.headers.get("last-event-id"));
        return new Response(wire, { headers });
      },
    });
    const sync = client.syncProfile({
      profile: patchProfile,
      credential: null,
    });
    try {
      await vi.advanceTimersByTimeAsync(30_000);
      return opened
        .slice(1)
        .map(
          (at, index) => Math.floor((at - (opened[index] ?? 0)) / 250) * 250,
        );
    } finally {
      sync.stop();
      await sync.done.catch(() => {});
    }
  }
  const backoff = [
    0, 250, 500, 1_000, 2_000, 4_000, 5_000, 5_000, 5_000, 5_000,
  ];

  it("waits longer after each Bootstrap that a Reset follows", async () => {
    const wire = `${event("bootstrap", bootstrap, "cut.a+/=")}${event("reset", reset)}`;
    expect(await waits(() => wire)).toEqual(backoff);
  });

  it("waits the same after each Bootstrap that nothing follows, and each lost scope", async () => {
    const scope = event("reset", { kind: "reset", reason: "scope_changed" });
    const wire = event("bootstrap", bootstrap, "cut.a+/=");
    expect(await waits((cursor) => (cursor === null ? wire : scope))).toEqual(
      backoff,
    );
  });

  it("waits the same after each Patch that does not follow its Cursor", async () => {
    const gap = { ...patch, predecessor: "elsewhere" };
    const wires = [
      event("bootstrap", bootstrap, "cut.a+/="),
      event("patch", gap, patch.cursor),
    ];
    expect(
      await waits((cursor) => wires[cursor === null ? 0 : 1] ?? null),
    ).toEqual(backoff);
  });

  it("starts at once after a Reset on a stream that lasted", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
    const client = createClient({
      baseUrl: "http://fixture.invalid",
      http: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              streams.push(controller);
              controller.enqueue(
                text.encode(event("bootstrap", bootstrap, "cut.a+/=")),
              );
            },
          }),
          { headers },
        ),
    });
    const sync = client.syncProfile({
      profile: patchProfile,
      credential: null,
    });
    try {
      for (let opened = 1; opened <= 4; opened++) {
        await vi.advanceTimersByTimeAsync(5_100);
        expect(streams).toHaveLength(opened);
        streams.at(-1)?.enqueue(text.encode(event("reset", reset)));
        await vi.advanceTimersByTimeAsync(20);
        expect(streams).toHaveLength(opened + 1);
      }
    } finally {
      sync.stop();
      await sync.done.catch(() => {});
    }
  });
});

describe("the size of one event", () => {
  it("is counted in bytes over all its lines and parts, and starts again after each event", () => {
    const whole = "event: patch\nid: a\ndata: é\ndata: b\n";
    const bytes = text.encode(whole).byteLength;
    for (const parts of [[whole], [...whole]]) {
      const read = (limit: number) => {
        const feed = sseFrames(limit);
        return [...parts, "\n", ...parts, "\n"].flatMap((part) => [
          ...feed(part),
        ]);
      };
      expect(read(bytes)).toEqual([
        { event: "patch", id: "a", data: "é\nb" },
        { event: "patch", id: "a", data: "é\nb" },
      ]);
      expect(() => read(bytes - 1)).toThrow("The Todo server sent an event");
    }
  });

  it.each(["data: ", ": a comment ", "data: x\n", "data\n", "unknown: \n"])(
    "is limited for an event that repeats %j and never ends",
    (part) => {
      const feed = sseFrames(1_000);
      const repeat = () => {
        for (let turn = 0; turn < 1_000; turn++) [...feed(part)];
      };
      expect(repeat).toThrow("The Todo server sent an event larger than");
    },
  );

  it("is 64 MiB, so that a large Bootstrap passes", () => {
    const feed = sseFrames();
    const part = "x".repeat(mebibyte);
    [...feed("data: ")];
    for (let sent = 0; sent < 63; sent++) [...feed(part)];
    expect([...feed("\n\n")][0]?.data.length).toBe(63 * mebibyte);
    [...feed("data: ")];
    for (let sent = 0; sent < 63; sent++) [...feed(part)];
    expect(() => [...feed(part)]).toThrow("larger than 64 MiB");
  });

  it("ends a Patch stream that goes past it, and cancels the connection", async () => {
    const { stream, response } = endless();
    const client = createClient({
      baseUrl: "http://fixture.invalid",
      http: async () => response(),
    });
    const scope = client.setScope({ credential: null, profile: patchProfile });
    await expect(
      scope.patches({ maxEventBytes: mebibyte }).next(),
    ).rejects.toMatchObject({
      code: "invalid_response",
      message: "The Todo server sent an event larger than 1 MiB.",
    });
    expect(stream).toEqual({
      sent: mebibyte,
      cancelled: true,
    });
  });
});

describe("a route whose Patch stream sends one endless event", () => {
  const patches = (ladder: ReturnType<typeof ladderOver>, resumes = false) => {
    const client = createClient({ baseUrl: remoteOrigin, http: ladder.http });
    return client
      .setScope({ credential: secret, profile: patchProfile })
      .patches(resumes ? { cursor } : {});
  };

  it("is left for the next route, and holds no more than the limit", async () => {
    const net = network();
    const { stream, response } = endless();
    net.answers((_request, route) =>
      route === lan
        ? response()
        : new Response(event("bootstrap", bootstrap, "cut.a+/="), { headers }),
    );
    net.builds.set(lan, "a".repeat(40));
    const ladder = ladderOver(net, { maxEventBytes: mebibyte });
    await ladder.connect({ complete: true });
    await expect(patches(ladder).next()).resolves.toMatchObject({
      value: { kind: "bootstrap" },
    });
    expect(net.seen.map(({ route }) => route)).toEqual([lan, tailnet]);
    expect(stream).toEqual({ sent: mebibyte, cancelled: true });
  });

  it("is a failure that names the limit when no other route is left", async () => {
    const net = network();
    const { stream, response } = endless(":\ndata: ");
    net.answers(response);
    const ladder = ladderOver(net, {
      routes: [lan],
      maxEventBytes: mebibyte,
    });
    await expect(patches(ladder).next()).rejects.toMatchObject({
      code: "invalid_response",
      message: "The Todo server sent an event larger than 1 MiB.",
    });
    expect(stream).toEqual({ sent: mebibyte, cancelled: true });
  });

  it("does not matter to a large Bootstrap", async () => {
    const net = network();
    const wide = wideBootstrap();
    const wire = text.encode(event("bootstrap", wide, "wide.cut"));
    expect(wire.byteLength).toBeGreaterThan(10 * mebibyte);
    net.answers(() => splitResponse(wire));
    const client = createClient({
      baseUrl: remoteOrigin,
      http: ladderOver(net).http,
    });
    const feed = client
      .setScope({ credential: secret, profile: patchProfile })
      .patches();
    const { value } = await feed.next();
    expect(value?.kind === "bootstrap" && value.tasks.length).toBe(1_200);
  });
});

describe("a route whose Patch stream promises a heartbeat that cannot be read", () => {
  it.each(["0", "-1", "NaN", "abc", "1e9"])(
    "is left for the next route: %s",
    async (heartbeat) => {
      const net = network();
      const streams = feeds(net);
      const http = async (request: Request) => {
        const response = await net.http(request);
        if (
          new URL(request.url).origin === lan &&
          response.headers.get("content-type") === "text/event-stream"
        )
          response.headers.set(STREAM_HEARTBEAT_HEADER, heartbeat);
        return response;
      };
      const ladder = ladderOver(net, { transport: http });
      await ladder.connect({ complete: true });
      const client = createClient({ baseUrl: remoteOrigin, http: ladder.http });
      const feed = client
        .setScope({ credential: secret, profile: patchProfile })
        .patches();
      await expect(feed.next()).resolves.toMatchObject({
        value: { kind: "bootstrap" },
      });
      expect(streams.map(({ route }) => route)).toEqual([lan, tailnet]);
      expect(streams[0]?.ended).toBe(true);
      expect(ladder.diagnostics().active).toBe(tailnet);
      await feed.return();
    },
  );

  it("is named when it is the only one", async () => {
    const net = network();
    net.answers(
      () =>
        new Response(event("bootstrap", bootstrap, "cut.a+/="), {
          headers: { ...headers, [STREAM_HEARTBEAT_HEADER]: "0" },
        }),
    );
    const client = createClient({
      baseUrl: remoteOrigin,
      http: ladderOver(net, { routes: [lan] }).http,
    });
    await expect(
      client
        .setScope({ credential: secret, profile: patchProfile })
        .patches()
        .next(),
    ).rejects.toMatchObject({
      code: "server_required",
      message: expect.stringContaining(
        "promised a heartbeat that cannot be read",
      ),
    });
  });
});
