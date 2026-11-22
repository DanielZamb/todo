import native from "node:child_process";
import { expect, it } from "@effect/vitest";
import { vi } from "vitest";
import { withCleanup } from "../src/cleanup-error.mjs";
import {
  runScenario,
  type SseOptions,
  type SseStream,
  sseDriver,
} from "../src/index.ts";
import type { SseSession } from "../src/sse/driver.ts";
import { resultDetail } from "./result-detail.ts";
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

it.each([
  {
    step: "open",
    witness: "missing-cache-control",
    message:
      "GET /profiles/fixture/events?case=missing-cache-control HTTP 200: /headers/cache-control: required response header is missing",
  },
  {
    step: "read",
    witness: "operation-missing-event",
    message: "/frame/data/event does not satisfy served schema",
  },
] as const)(
  "keeps the SSE $step failure with a receiver-dependent close",
  async ({ step, witness, message }) =>
    withFixture(async (owner) => {
      let closes = 0;
      const session: SseSession = {
        request: owner.request,
        async openSse(path, options) {
          const opened = await owner.open(path, options);
          if (opened.kind !== "stream")
            throw new Error("Expected fixture stream");
          const stream = {
            raw: opened.stream,
            read() {
              return this.raw.read();
            },
            close() {
              const closed = this.raw.close();
              closes++;
              return closed;
            },
          };
          return { ...opened, stream };
        },
      };
      const result = await runScenario(
        {
          id: `sse-receiver-${step}`,
          normalize: [],
          steps: [
            {
              id: "open",
              surface: "sse",
              input: {
                kind: "open",
                stream: "events",
                path: `/profiles/fixture/events?case=${witness}`,
              },
              expect: [],
            },
            ...(step === "read"
              ? [
                  {
                    id: "read",
                    surface: "sse",
                    input: { kind: "read", stream: "events" },
                    expect: [],
                  },
                ]
              : []),
          ],
        },
        {
          drivers: { sse: sseDriver() },
          signal: owner.signal,
          withSession: (use) => use(session),
        },
      );
      expect(result).toMatchObject({
        kind: "failed",
        failure: { kind: "driver", step, surface: "sse", message },
      });
      expect(closes).toBe(1);
      stopped(owner);
    }),
  15_000,
);

it("keeps the wire failure and both closure errors in the public Scenario result", async () => {
  await withFixture(async (owner) => {
    const streamFailure = new Error("controlled stream close failure");
    const sessionFailure = new Error("controlled session close failure");
    const session: SseSession = {
      request: owner.request,
      async openSse(path, options) {
        const opened = await owner.open(path, options);
        if (opened.kind !== "stream")
          throw new Error("Expected fixture stream");
        return {
          ...opened,
          stream: {
            read: () => opened.stream.read(),
            async close() {
              await opened.stream.close();
              throw streamFailure;
            },
          },
        };
      },
    };
    const result = await runScenario(
      {
        id: "sse-two-closure-errors",
        normalize: [],
        steps: [
          {
            id: "open",
            surface: "sse",
            input: {
              kind: "open",
              stream: "events",
              path: "/profiles/fixture/events?case=operation-missing-event",
            },
            expect: [],
          },
          {
            id: "read",
            surface: "sse",
            input: { kind: "read", stream: "events" },
            expect: [],
          },
        ],
      },
      {
        drivers: { sse: sseDriver() },
        signal: owner.signal,
        async withSession(use) {
          // Model a caller which reports its own closure error after the Driver rejects.
          await Promise.allSettled([use(session)]);
          await owner.finishStreams();
          throw sessionFailure;
        },
      },
    );
    expect(result, resultDetail(result)).toMatchObject({
      kind: "failed",
      failure: {
        kind: "teardown",
        during: {
          kind: "driver",
          step: "read",
          surface: "sse",
          message: "/frame/data/event does not satisfy served schema",
        },
        causes: [streamFailure.message, sessionFailure.message],
      },
    });
    stopped(owner);
  });
}, 15_000);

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

it("preserves cancellation at the real client exit without signaling that group", async () => {
  await withFixture(async (owner) => {
    const cancellation = new AbortController();
    const spawn = native.spawn;
    const kill = process.kill.bind(process);
    const exitReason = new Error("cancelled when the owned SSE client exited");
    let connection: SseStream | undefined;
    let ending: Promise<Response> | undefined;
    let client: number | undefined;
    let closingRead = false;
    const signals: Parameters<typeof process.kill>[1][] = [];
    const spawnSpy = vi
      .spyOn(native, "spawn")
      .mockImplementation((file, args, options) => {
        const child = spawn(file, args, options);
        if (args?.some((arg) => arg.endsWith("/scripts/sse-client.ts"))) {
          client = child.pid;
          child.once("exit", (exitCode, signal) => {
            process.stdout.write(
              `${JSON.stringify({
                command: [file, ...args],
                operation: "child exit before stdout close",
                pgid: child.pid,
                exitCode,
                signal,
                server: owner.server,
                root: owner.root,
              })}\n`,
            );
            cancellation.abort(exitReason);
          });
        }
        return child;
      });
    const killSpy = vi
      .spyOn(process, "kill")
      .mockImplementation((pid, signal) => {
        if (client !== undefined && pid === -client) signals.push(signal);
        return kill(pid, signal);
      });
    const run = async () => {
      const driver = sseDriver();
      const input = { kind: "read", stream: "events" };
      const result = await runScenario<SseSession>(
        {
          id: "cancel-at-client-exit",
          normalize: [],
          steps: [
            {
              id: "open",
              surface: "sse",
              input: {
                kind: "open",
                stream: "events",
                path: "/profiles/fixture/events?case=held",
              },
              expect: [],
            },
            {
              id: "ready",
              surface: "sse",
              input,
              expect: [{ path: "/frame", value: ready.frame }],
            },
            { id: "end", surface: "sse", input, expect: [] },
          ],
        },
        {
          drivers: {
            sse(context) {
              if (
                context.input === null ||
                typeof context.input !== "object" ||
                !("kind" in context.input) ||
                context.input.kind !== "read"
              )
                return driver(context);
              if (closingRead) ending = owner.request("/finish-held");
              closingRead = true;
              return driver(context);
            },
          },
          signal: cancellation.signal,
          withSession(use) {
            return withCleanup(
              () =>
                use({
                  openSse: async (path, options) => {
                    const opened = await owner.open(path, options);
                    if (opened.kind !== "stream")
                      throw new Error("Expected fixture stream");
                    connection = opened.stream;
                    return opened;
                  },
                  request: owner.request,
                }),
              () => connection?.close(),
            );
          },
        },
      );
      expect((await ending)?.status).toBe(204);
      expect(result).toMatchObject({
        kind: "failed",
        failure: { kind: "aborted", step: "end", message: exitReason.message },
      });
      expect(signals).toEqual([]);
      stopped(owner);
      expect(owner.transcript.at(-1)).toMatchObject({
        kind: "stopped",
        exitCode: 0,
        signal: null,
        remaining: 0,
        unreaped: 0,
      });
    };
    await withCleanup(
      run,
      () => killSpy.mockRestore(),
      () => spawnSpy.mockRestore(),
    );
  });
}, 15_000);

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
