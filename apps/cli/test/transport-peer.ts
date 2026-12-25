import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Socket } from "node:net";

export type WireRequest = {
  socket: number;
  method: string | undefined;
  path: string | undefined;
  body: string;
  authorization: string | undefined;
  cookie: string | undefined;
  trace: string | string[] | undefined;
  request: string | string[] | undefined;
};

/** An answer that is no success. */
export class PeerRefusal {
  constructor(
    readonly status: number,
    readonly body: object,
  ) {}
}

/** A Patch stream that sends these events and then stays open. */
export class PeerStream {
  constructor(readonly events: string) {}
}

export async function transportPeer(
  reply: (
    request: WireRequest,
  ) => object | "close" | "silent" | { status: 421 },
) {
  const requests: WireRequest[] = [];
  const sockets = new Map<Socket, number>();
  let socketCount = 0;
  const server = createServer((request, response) => {
    const transport = request.socket;
    const id = sockets.get(transport);
    assert.ok(id);
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      assert.equal(request.complete, true);
      const seen = {
        socket: id,
        method: request.method,
        path: request.url,
        body: Buffer.concat(chunks).toString(),
        authorization: request.headers.authorization,
        cookie: request.headers.cookie,
        trace: request.headers["x-todo-trace"],
        request: request.headers["x-todo-request"],
      };
      requests.push(seen);
      const answer = reply(seen);
      if (answer === "close") {
        transport.destroy();
        return;
      }
      if (answer === "silent") return;
      if (answer instanceof PeerStream) {
        response.writeHead(200, {
          "Content-Type": "text/event-stream",
          "X-Todo-Contract-Major": "1",
          "Cache-Control": "no-store",
        });
        response.write(answer.events);
        return;
      }
      const refusal = answer instanceof PeerRefusal ? answer : undefined;
      const json = JSON.stringify(refusal ? refusal.body : answer);
      response.writeHead(
        refusal?.status ??
          ("status" in answer && answer.status === 421 ? 421 : 200),
        {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(json),
          "X-Todo-Contract-Major": "1",
          "Cache-Control": "no-store",
        },
      );
      response.end(json);
    });
  });
  server.on("connection", (socket) => {
    sockets.set(socket, ++socketCount);
    socket.once("close", () => sockets.delete(socket));
  });
  const origin = await new Promise<string>((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      assert.notEqual(address.port, 4310);
      assert.notEqual(address.port, 14310);
      ready(`http://127.0.0.1:${address.port}`);
    });
  });
  return {
    origin,
    requests,
    get socketCount() {
      return socketCount;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        for (const socket of sockets.keys()) socket.destroy();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
