import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "@effect/vitest";
import { createClient, HttpRefusal } from "@todo/client-core";
import { Task } from "@todo/contract";
import { created, later } from "./fixture-operation-rows.ts";

type Script = (request: IncomingMessage) => {
  readonly status?: number;
  readonly chunks: readonly string[];
  /** Keep the stream open after the chunks, as the server does at the tail. */
  readonly hold?: boolean;
  readonly type?: string;
};
const frame = (event: string, data: unknown, id?: string) =>
  `event: ${event}\n${id === undefined ? "" : `id: ${id}\n`}data: ${JSON.stringify(data)}\n\n`;
const ready = frame("ready", null);
const operation = (row: { seq: number }) =>
  frame("operation", row, String(row.seq));

async function peer(script: Script) {
  const seen: { path?: string; headers: IncomingMessage["headers"] }[] = [];
  let closed = 0;
  const server = createServer((request, response) => {
    seen.push({
      ...(request.url && { path: request.url }),
      headers: request.headers,
    });
    const plan = script(request);
    response.on("close", () => {
      closed += 1;
    });
    response.writeHead(plan.status ?? 200, {
      "Content-Type": plan.type ?? "text/event-stream",
      "X-Todo-Contract-Major": "1",
    });
    for (const chunk of plan.chunks) response.write(chunk);
    if (!plan.hold) response.end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  expect([4310, 14310]).not.toContain(port);
  const client = createClient({ baseUrl: `http://127.0.0.1:${port}` });
  return {
    seen,
    get closed() {
      return closed;
    },
    scope: client.setScope({
      credential: "fixture-only",
      profile: Task.fields.profile_id.make("m63-a"),
    }),
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
const options = { generation: "initial", deadlineMs: 150 };

it("asks for the sequence before the one it wants, in its own Profile and generation, with the caller's credential", async () => {
  const p = await peer(() => ({
    chunks: [ready, operation(created)],
    hold: true,
  }));
  try {
    const found = await p.scope.operation(7, options);
    expect(found?.seq).toBe(7);
    expect(found?.event.kind).toBe("TaskCreated");
    expect(p.seen).toHaveLength(1);
    expect(p.seen[0]?.path).toBe("/profiles/m63-a/events");
    expect(p.seen[0]?.headers).toMatchObject({
      accept: "text/event-stream",
      "last-event-id": "6",
      "x-todo-generation": "initial",
      "x-todo-client": "cli",
      authorization: "Bearer fixture-only",
    });
  } finally {
    await p.close();
  }
});

it("closes the stream as soon as it has the first operation frame", async () => {
  const p = await peer(() => ({
    chunks: [ready, operation(created)],
    hold: true,
  }));
  try {
    await p.scope.operation(7, { generation: "initial", deadlineMs: 5000 });
    await new Promise((done) => setTimeout(done, 100));
    expect(p.closed).toBe(1);
  } finally {
    await p.close();
  }
});

it("finds nothing when the first frame is a later sequence: the sequence was not a committed operation", async () => {
  const p = await peer(() => ({
    chunks: [ready, operation(later)],
    hold: true,
  }));
  try {
    expect(await p.scope.operation(8, options)).toBeUndefined();
    expect(p.seen[0]?.headers["last-event-id"]).toBe("7");
  } finally {
    await p.close();
  }
});

it("finds nothing when the server says the sequence lies outside the generation's window", async () => {
  const p = await peer(() => ({
    chunks: [ready, frame("reload", { generation: "restored-1", seq: 3 })],
    hold: true,
  }));
  try {
    const started = performance.now();
    expect(
      await p.scope.operation(7, { generation: "initial", deadlineMs: 5000 }),
    ).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(1000);
    await new Promise((done) => setTimeout(done, 100));
    expect(p.closed).toBe(1);
  } finally {
    await p.close();
  }
});

it("finds nothing, and closes the stream, when no frame arrives before the deadline", async () => {
  const p = await peer(() => ({ chunks: [ready], hold: true }));
  try {
    const started = performance.now();
    expect(await p.scope.operation(99, options)).toBeUndefined();
    const elapsed = performance.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(140);
    expect(elapsed).toBeLessThan(1000);
    await new Promise((done) => setTimeout(done, 100));
    expect(p.closed).toBe(1);
  } finally {
    await p.close();
  }
});

it("finds nothing when the stream ends before any operation", async () => {
  const p = await peer(() => ({ chunks: [ready] }));
  try {
    expect(await p.scope.operation(5, options)).toBeUndefined();
  } finally {
    await p.close();
  }
});

it("refuses a frame it does not know, an id that disagrees and a body that is not an operation", async () => {
  for (const chunks of [
    [ready, frame("patch", {})],
    [ready, frame("operation", created, "8")],
    [ready, frame("operation", { seq: 7, event: {} }, "7")],
  ]) {
    const p = await peer(() => ({ chunks }));
    try {
      await expect(p.scope.operation(7, options)).rejects.toMatchObject({
        code: "invalid_response",
      });
    } finally {
      await p.close();
    }
  }
});

it("refuses a response that is not an event stream or whose status is not 200", async () => {
  const notStream = await peer(() => ({
    chunks: ["{}"],
    type: "application/json",
  }));
  try {
    await expect(notStream.scope.operation(7, options)).rejects.toMatchObject({
      code: "invalid_response",
    });
  } finally {
    await notStream.close();
  }
  const forbidden = await peer(() => ({
    status: 403,
    type: "application/json",
    chunks: [
      JSON.stringify({
        _tag: "Forbidden",
        message: "profile_scope",
        exit_code: 3,
        exit_meaning: "not found or auth missing",
      }),
    ],
  }));
  try {
    await expect(forbidden.scope.operation(7, options)).rejects.toBeInstanceOf(
      HttpRefusal,
    );
  } finally {
    await forbidden.close();
  }
});

it("waits one second by default, no longer, for a frame", async () => {
  const p = await peer(() => ({ chunks: [ready], hold: true }));
  try {
    const started = performance.now();
    expect(
      await p.scope.operation(99, { generation: "initial" }),
    ).toBeUndefined();
    const elapsed = performance.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(950);
    expect(elapsed).toBeLessThan(2500);
  } finally {
    await p.close();
  }
});
