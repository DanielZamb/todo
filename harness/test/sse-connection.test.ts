import { expect, it } from "@effect/vitest";
import { type SseOptions, sseDriver } from "../src/index.ts";
import { type Fixture, withFixture } from "./sse-owned-fixture.ts";

const ready = {
  kind: "frame",
  frame: { event: "ready", data: null },
  lastEventId: "",
};
async function stream(owner: Fixture, path: string, options?: SseOptions) {
  const opened = await owner.open(path, options);
  if (opened.kind !== "stream") throw new Error("Expected fixture stream");
  return opened.stream;
}

function stopped(owner: Fixture) {
  const starts = owner.transcript.filter((item) => item.kind === "started");
  expect(starts).toHaveLength(1);
  const pgid = starts[0]?.pgid;
  expect(pgid).toBeTypeOf("number");
  expect(owner.groups.get(pgid ?? 0)).toBe(0);
  expect(owner.transcript).toContainEqual(
    expect.objectContaining({
      kind: "stopped",
      pgid,
      remaining: 0,
    }),
  );
}

it(
  "observes terminal frame and clean EOF with raw bytes and headers kept as evidence",
  async () =>
    withFixture(async (owner) => {
      const driver = sseDriver();
      const input = {
        session: { openSse: owner.open, request: owner.request },
        signal: owner.signal,
      };
      expect(
        await driver({
          ...input,
          input: {
            kind: "open",
            stream: "events",
            path: "/profiles/fixture/events",
          },
        }),
      ).toEqual({
        kind: "stream",
        status: 200,
        headers: {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
          "x-todo-contract-major": "1",
        },
      });
      const read = () =>
        driver({ ...input, input: { kind: "read", stream: "events" } });
      expect(await read()).toEqual(ready);
      expect(await read()).toEqual({
        kind: "frame",
        frame: {
          event: "effect/http-api/stream/failure",
          data: [
            {
              _tag: "Fail",
              error: {
                _tag: "Unauthorized",
                exit_code: 3,
                message: "fixture revoked",
                exit_meaning: "not found or auth missing",
              },
            },
          ],
        },
        lastEventId: "",
      });
      expect(await read()).toEqual({ kind: "end" });
      const wire = Buffer.concat(
        owner.transcript.flatMap((item) =>
          item.kind === "bytes" ? [Buffer.from(item.base64, "base64")] : [],
        ),
      ).toString();
      expect(wire).toBe(
        'event: ready\ndata: null\n\nevent: effect/http-api/stream/failure\ndata: [{"_tag":"Fail","error":{"_tag":"Unauthorized","exit_code":3,"message":"fixture revoked","exit_meaning":"not found or auth missing"}}]\n\nevent: partial\ndata: 999\n',
      );
      expect(owner.transcript).toContainEqual(
        expect.objectContaining({ kind: "handshake", status: 200 }),
      );
      stopped(owner);
    }),
  15_000,
);

it(
  "reports a bounded unauthorized response and observes its contract-major header",
  async () =>
    withFixture(async (owner) => {
      const driver = sseDriver();
      const session = { openSse: owner.open, request: owner.request };
      expect(
        await driver({
          session,
          input: {
            kind: "open",
            stream: "fixture",
            path: "/profiles/fixture/events?case=refusal",
          },
          signal: owner.signal,
        }),
      ).toEqual({
        kind: "response",
        status: 401,
        headers: {
          "content-type": "application/json",
          "x-todo-contract-major": "1",
        },
        body: { _tag: "Unauthorized", exit_code: 3 },
      });
      stopped(owner);
      await expect(
        owner.open("/oversize-refusal", { maxBufferedBytes: 5 }),
      ).rejects.toThrow("SSE response body exceeds 5 bytes");
      expect(owner.transcript.at(-1)).toMatchObject({
        kind: "stopped",
        exitCode: 0,
        signal: null,
      });
      expect(await (await owner.request("/wait/oversize-refusal")).text()).toBe(
        "disconnected",
      );
    }),
  15_000,
);

it(
  "closes the socket immediately after explicit close, with an in-flight read",
  async () =>
    withFixture(async (owner) => {
      const connection = await stream(owner, "/held");
      expect(await connection.read()).toEqual({ ...ready, wireData: "null" });
      const pending = expect(connection.read()).rejects.toThrow(
        "SSE connection closed",
      );
      await expect(connection.read()).rejects.toThrow(
        "SSE connection already has a pending read",
      );
      await connection.close();
      await pending;
      stopped(owner);
      expect(await (await owner.request("/wait/held")).text()).toBe(
        "disconnected",
      );
    }),
  15_000,
);

it(
  "disconnects on external cancellation even without a pending read",
  async () =>
    withFixture(async (owner) => {
      const cancellation = new AbortController();
      const connection = await stream(owner, "/held", {
        signal: cancellation.signal,
      });
      expect(await connection.read()).toEqual({ ...ready, wireData: "null" });
      cancellation.abort(new Error("test cancellation"));
      expect(await (await owner.request("/wait/held")).text()).toBe(
        "disconnected",
      );
      await expect(connection.read()).rejects.toThrow("test cancellation");
      stopped(owner);
    }),
  15_000,
);

it(
  "disconnects on a deadline while the server is waiting",
  async () =>
    withFixture(async (owner) => {
      const connection = await stream(owner, "/held", { timeoutMs: 1_000 });
      expect(await connection.read()).toEqual({ ...ready, wireData: "null" });
      await expect(connection.read()).rejects.toMatchObject({
        name: "TimeoutError",
      });
      stopped(owner);
      expect(await (await owner.request("/wait/held")).text()).toBe(
        "disconnected",
      );
    }),
  15_000,
);

it(
  "cleans up immediately when partial data exceeds its buffer limit",
  async () =>
    withFixture(async (owner) => {
      const connection = await stream(owner, "/limit", {
        maxBufferedBytes: 24,
      });
      await expect(connection.read()).rejects.toThrow(
        "SSE frame exceeds 24 bytes",
      );
      stopped(owner);
      expect(await (await owner.request("/wait/limit")).text()).toBe(
        "disconnected",
      );
    }),
  15_000,
);

it(
  "cleans up immediately when framed JSON is malformed",
  async () =>
    withFixture(async (owner) => {
      const connection = await stream(owner, "/malformed");
      await expect(connection.read()).rejects.toThrow(
        "SSE frame data is not valid JSON",
      );
      stopped(owner);
      expect(await (await owner.request("/wait/malformed")).text()).toBe(
        "disconnected",
      );
    }),
  15_000,
);

it(
  "distinguishes a broken HTTP stream from ordinary EOF",
  async () =>
    withFixture(async (owner) => {
      const connection = await stream(owner, "/broken");
      expect(await connection.read()).toEqual({ ...ready, wireData: "null" });
      expect((await owner.request("/cut")).status).toBe(204);
      await expect(connection.read()).rejects.toThrow(
        "Sandboxed SSE client exited with 1",
      );
      stopped(owner);
    }),
  15_000,
);

it(
  "does not follow redirects and requires SSE media on successful handshake",
  async () =>
    withFixture(async (owner) => {
      const redirect = await owner.open("/redirect");
      expect(redirect).toMatchObject({
        status: 302,
        kind: "response",
        body: "",
      });
      await expect(owner.open("/wrong-media")).rejects.toThrow(
        "SSE HTTP 200 requires text/event-stream",
      );
      expect(owner.transcript.at(-1)).toMatchObject({
        kind: "stopped",
        exitCode: 0,
        signal: null,
      });
      expect(await (await owner.request("/wait/wrong-media")).text()).toBe(
        "disconnected",
      );
    }),
  15_000,
);

it(
  "both boundaries refuse both reserved ports",
  async () =>
    withFixture(async (owner) => {
      for (const port of [4310, 14310]) {
        await owner.checkReserved(port, "supervisor");
        await owner.checkReserved(port, "client");
      }
    }),
  15_000,
);
