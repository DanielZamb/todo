import { afterEach, expect, it } from "@effect/vitest";
import { HttpServerResponse } from "effect/http";
import { feedResponse, type Publications } from "../src/feed/connection.ts";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A feed that sends `frames` and then has nothing more to say. */
async function* quiet(
  frames: readonly string[],
  signal: AbortSignal,
): Publications {
  for (const frame of frames)
    yield {
      fence: {
        deliver: (send: () => unknown) => ({
          kind: "delivered",
          value: send(),
        }),
      } as never,
      bytes: new TextEncoder().encode(frame),
    };
  await new Promise<void>((resolve) =>
    signal.addEventListener("abort", () => resolve(), { once: true }),
  );
  return undefined;
}

function serve(mode: "legacy" | "patch", frames: readonly string[]) {
  const lifetime = new AbortController();
  let closed = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) =>
      HttpServerResponse.toWeb(
        feedResponse({
          open: {
            kind: "opened",
            grant: {} as never,
            close: () => {
              closed += 1;
            },
          },
          lifetime,
          request: request.signal,
          mode,
          read: quiet(frames, lifetime.signal),
          heartbeatMs: 20,
        }),
      ),
  });
  cleanups.push(() => server.stop(true));
  return { url: server.url, lifetime, closed: () => closed };
}

async function readFor(response: Response, ms: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("No body");
  let text = "";
  const deadline = setTimeout(() => void reader.cancel(), ms);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  clearTimeout(deadline);
  return text;
}

it("sends comments on a quiet Patch stream and says how often", async () => {
  const { url, lifetime, closed } = serve("patch", ["event: a\ndata: 1\n\n"]);
  const response = await fetch(url);
  expect(response.headers.get("x-todo-stream-heartbeat-seconds")).toBe("15");
  const text = await readFor(response, 200);
  expect(text.startsWith("event: a\ndata: 1\n\n")).toBe(true);
  const comments = text.slice("event: a\ndata: 1\n\n".length);
  expect(comments).toMatch(/^(?::\n\n){3,}$/u);
  // A client that left stops the timer with the stream.
  const deadline = Date.now() + 5_000;
  while (closed() === 0 && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 5));
  expect(closed()).toBeGreaterThan(0);
  expect(lifetime.signal.aborted).toBe(true);
});

it("adds nothing to the legacy stream", async () => {
  const { url } = serve("legacy", ["event: a\ndata: 1\n\n"]);
  const response = await fetch(url);
  expect(response.headers.has("x-todo-stream-heartbeat-seconds")).toBe(false);
  expect(await readFor(response, 120)).toBe("event: a\ndata: 1\n\n");
});

it("does not pile comments up for a client that stopped reading", async () => {
  const lifetime = new AbortController();
  const response = HttpServerResponse.toWeb(
    feedResponse({
      open: { kind: "opened", grant: {} as never, close: () => {} },
      lifetime,
      request: new AbortController().signal,
      mode: "patch",
      read: quiet([], lifetime.signal),
      heartbeatMs: 5,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  const reader = response.body?.getReader();
  if (!reader) throw new Error("No body");
  const first = await reader.read();
  expect(new TextDecoder().decode(first.value)).toBe(":\n\n");
  lifetime.abort();
  await reader.cancel();
});
