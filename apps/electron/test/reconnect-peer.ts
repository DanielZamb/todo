import assert from "node:assert/strict";
import { createServer } from "node:http";
import { original } from "../../../packages/client-core/test/intent-fixture.ts";
import {
  frame,
  full,
  headers,
} from "../../../packages/client-core/test/sync-fixture.ts";

export async function reconnectPeer(name: "A" | "B") {
  const requests: string[] = [];
  const writing = Promise.withResolvers<void>();
  const writeClosed = Promise.withResolvers<void>();
  const feedClosed = Promise.withResolvers<void>();
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    if (request.url === "/health" && request.method === "GET") {
      response.writeHead(200, {
        "Content-Type": "application/json",
        "X-Todo-Contract-Major": "1",
      });
      response.end(
        JSON.stringify({
          service: "todo-server",
          build: "dev",
          contract: `fixture-${name}`,
          contract_major: 1,
        }),
      );
      return;
    }
    if (request.url === "/profiles/work/patches" && request.method === "GET") {
      response.on("close", () => feedClosed.resolve());
      response.writeHead(200, headers);
      response.write(
        frame(full({ cursor: `peer-${name}`, tasks: [original] })),
      );
      return;
    }
    if (
      request.url === "/profiles/work/tasks/draft" &&
      request.method === "PATCH"
    ) {
      response.on("close", () => writeClosed.resolve());
      request.on("end", () => writing.resolve());
      request.resume();
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0 }, resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const { port } = address;
  assert.ok(port > 0 && port !== 4310 && port !== 14310);
  return {
    port,
    origin: `http://127.0.0.1:${port}`,
    requests,
    writing: writing.promise,
    writeClosed: writeClosed.promise,
    feedClosed: feedClosed.promise,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
