import assert from "node:assert/strict";
import { createServer } from "node:net";

const database = process.env.TODO_DB;
assert.ok(database && process.env.TODO_PORT === "0");
const log = (kind: string, fields = {}) => {
  process.stdout.write(`${JSON.stringify({ kind, ...fields })}\n`);
};
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request, listener) {
    const path = new URL(request.url).pathname;
    switch (path) {
      case "/fixture/redirect":
        log("redirect-request");
        return Response.redirect(
          new URL("/fixture/redirect-target", request.url),
        );
      case "/fixture/redirect-target":
        log("redirect-target-reached");
        return new Response("unexpected");
      case "/fixture/patches": {
        listener.timeout(request, 0);
        request.signal.addEventListener("abort", () => log("request-aborted"), {
          once: true,
        });
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  "event: bootstrap\ndata: controlled\n\n",
                ),
              );
            },
            cancel() {
              log("stream-cancelled");
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      default:
        return new Response(null, { status: 404 });
    }
  },
});
const socket = createServer({ allowHalfOpen: true }, (peer) => {
  peer.on("error", () => peer.destroy());
  peer.resume();
  peer.on("end", () => {
    const reply = Buffer.from(
      JSON.stringify({
        kind: "endpoint",
        port: server.port,
        build: "dev",
        contract_major: 1,
      }),
    );
    const frame = Buffer.alloc(4 + reply.byteLength);
    frame.writeUInt32BE(reply.byteLength);
    reply.copy(frame, 4);
    peer.end(frame);
  });
});
socket.listen(`${database}.sock`, () =>
  log("server-ready", {
    build: "dev",
    state: "ready",
    port: server.port,
  }),
);
function stop() {
  socket.close();
  void server.stop(true);
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
