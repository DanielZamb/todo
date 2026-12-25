import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { Cursor, STREAM_HEARTBEAT_HEADER } from "@todo/contract";
import { Schema } from "effect";
import { createClient, serverRequired } from "../src/index.ts";
import { bootstrap, event, patchProfile } from "./patch-wires.ts";

const origin = "http://fixture.invalid";
const text = new TextEncoder();
const cursor = Schema.decodeUnknownSync(Cursor)("cut.a+/=");
const wire = text.encode(event("bootstrap", bootstrap, "cut.a+/="));

afterEach(() => {
  vi.useRealTimers();
});

/** Serves Patch streams that say only what the test tells them to. */
function streams(heartbeat?: string) {
  const opened: Array<{
    readonly cursor: string | null;
    readonly controller: ReadableStreamDefaultController<Uint8Array>;
    ended: boolean;
  }> = [];
  const client = createClient({
    baseUrl: origin,
    http: async (request) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            opened.push({
              cursor: request.headers.get("last-event-id"),
              controller,
              ended: false,
            });
          },
          cancel() {
            const last = opened.at(-1);
            if (last) last.ended = true;
          },
        }),
        {
          headers: {
            "Content-Type": "text/event-stream",
            "X-Todo-Contract-Major": "1",
            ...(heartbeat !== undefined && {
              [STREAM_HEARTBEAT_HEADER]: heartbeat,
            }),
          },
        },
      ),
  });
  const scope = client.setScope({ credential: null, profile: patchProfile });
  return { opened, client, scope };
}

const clock = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });

describe("a stream whose server promised a heartbeat every 15 s", () => {
  it("ends after 30 s of silence, counted from the last byte of any kind", async () => {
    clock();
    const { opened, scope } = streams("15");
    const feed = scope.patches({ cursor });
    let result: unknown;
    void feed.next().then((next) => {
      result = next;
    });
    await vi.advanceTimersByTimeAsync(1);
    opened[0]?.controller.enqueue(text.encode(":\n\n"));
    await vi.advanceTimersByTimeAsync(25_000);
    opened[0]?.controller.enqueue(text.encode(":\n\n"));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(result).toEqual({ done: true, value: undefined });
    expect(opened[0]?.ended).toBe(true);
  });

  it("is an unreachable server when it never sent anything", async () => {
    clock();
    const { scope } = streams("15");
    const failure = scope
      .patches({ cursor })
      .next()
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(30_100);
    expect(await failure).toMatchObject({
      code: "server_required",
      message: "The Todo server sent nothing for 30 s.",
    });
  });

  it("is opened again from its Cursor by a synced Profile", async () => {
    clock();
    const { opened, client } = streams("15");
    const sync = client.syncProfile({
      profile: patchProfile,
      credential: null,
    });
    try {
      await vi.advanceTimersByTimeAsync(1);
      opened[0]?.controller.enqueue(wire);
      await vi.waitFor(() => expect(sync.getSnapshot()).not.toBeNull());
      expect(opened).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(30_100);
      expect(opened).toMatchObject([
        { cursor: null, ended: true },
        { cursor: "cut.a+/=" },
      ]);
    } finally {
      sync.stop();
      await sync.done.catch(() => {});
    }
  });
});

it("lets the stream of an older server, which promises nothing, stay silent", async () => {
  clock();
  const { opened, scope } = streams();
  let settled = false;
  const next = scope.patches({ cursor }).next();
  void next.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await vi.advanceTimersByTimeAsync(1);
  opened[0]?.controller.enqueue(text.encode(":\n\n"));
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(settled).toBe(false);
});

it.each(["", "0", "-1", "NaN", "1.5", "15 s", "15, 15", "abc", "1e9", "99999"])(
  "refuses a stream whose heartbeat cannot be read: %j",
  async (heartbeat) => {
    clock();
    const { opened, scope } = streams(heartbeat);
    for (const options of [{ cursor }, { silenceMs: 15_000 }])
      await expect(scope.patches(options).next()).rejects.toMatchObject({
        code: "server_required",
        message:
          "The Todo Patch stream promised a heartbeat that cannot be read.",
      });
    expect(opened).toMatchObject([{ ended: true }, { ended: true }]);
  },
);

it.each([
  ["1", 2_000],
  ["5", 10_000],
  ["15", 30_000],
  ["16", 30_000],
  ["3600", 30_000],
  ["9999", 30_000],
])(
  "waits twice the heartbeat and never longer than 30 s: %s s",
  async (heartbeat, limit) => {
    clock();
    const { opened, scope } = streams(heartbeat);
    let result: unknown;
    void scope
      .patches({ cursor })
      .next()
      .then((next) => {
        result = next;
      });
    await vi.advanceTimersByTimeAsync(1);
    opened[0]?.controller.enqueue(text.encode(":\n\n"));
    await vi.advanceTimersByTimeAsync(limit - 100);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(result).toEqual({ done: true, value: undefined });
  },
);

it("fails after the silence that a caller allows, however the server behaves otherwise", async () => {
  clock();
  const { opened, scope } = streams("15");
  const failure = scope
    .patches({ silenceMs: 15_000, requireBootstrap: true })
    .next()
    .catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(1);
  // A large Bootstrap may take longer than that as a whole.
  for (let part = 0; part < 4; part++) {
    opened[0]?.controller.enqueue(wire.slice(part * 10, part * 10 + 10));
    await vi.advanceTimersByTimeAsync(10_000);
  }
  await vi.advanceTimersByTimeAsync(5_100);
  expect(await failure).toMatchObject({
    code: "server_required",
    message: "The Todo server sent nothing for 15 s.",
  });
});

it("may end inside a character, because the next stream repeats that event", async () => {
  const { opened, scope } = streams();
  const feed = scope.patches();
  const first = feed.next();
  await vi.waitFor(() => expect(opened).toHaveLength(1));
  opened[0]?.controller.enqueue(wire);
  expect((await first).value?.kind).toBe("bootstrap");
  const next = feed.next();
  opened[0]?.controller.enqueue(
    text.encode("event: patch\ndata: é").slice(0, -1),
  );
  opened[0]?.controller.close();
  await expect(next).resolves.toEqual({ done: true, value: undefined });
});

it("waits longer after each failed reconnect, up to 20 times the first delay", async () => {
  clock();
  const opened: number[] = [];
  let up = true;
  const client = createClient({
    baseUrl: origin,
    http: async () => {
      opened.push(performance.now());
      if (!up) throw serverRequired();
      up = false;
      return new Response(wire, {
        headers: {
          "Content-Type": "text/event-stream",
          "X-Todo-Contract-Major": "1",
        },
      });
    },
  });
  const sync = client.syncProfile({ profile: patchProfile, credential: null });
  try {
    await vi.waitFor(() => expect(sync.getSnapshot()).not.toBeNull());
    await vi.advanceTimersByTimeAsync(30_000);
    const waits = opened.slice(1).map((at, index) => {
      // The fake clock moves on while the Bootstrap is read.
      return Math.floor((at - (opened[index] ?? 0)) / 250) * 250;
    });
    expect(waits.slice(0, 9)).toEqual([
      0, 250, 500, 1_000, 2_000, 4_000, 5_000, 5_000, 5_000,
    ]);
  } finally {
    sync.stop();
    await sync.done.catch(() => {});
  }
});
