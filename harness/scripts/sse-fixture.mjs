import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const ready = "event: ready\ndata: null\n\n";
const terminal =
  'event: effect/http-api/stream/failure\ndata: [{"_tag":"Fail","error":{"_tag":"Unauthorized","exit_code":3,"message":"fixture revoked","exit_meaning":"not found or auth missing"}}]\n\n';
const variant = process.argv[2];
if (variant !== "candidate" && variant !== "rewrite")
  throw new Error("Expected a controlled served OpenAPI variant");
const document = readFileSync(
  new URL(
    `../fixtures/m1-6/controlled-${variant}-openapi.json`,
    import.meta.url,
  ),
);
const active = new Map();
const disconnected = new Set();
const waiters = new Map();

function hold(path, reply, text) {
  active.set(path, reply);
  reply.on("close", () => {
    active.delete(path);
    if (!reply.writableFinished) {
      disconnected.add(path);
      waiters.get(path)?.end("disconnected");
      waiters.delete(path);
    }
  });
  reply.write(text);
}

const server = createServer((request, reply) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const path = /^\/profiles\/[^/]+\/events$/u.test(url.pathname)
    ? `/${url.searchParams.get("case") ?? "clean"}`
    : url.pathname;
  if (variant === "rewrite") reply.setHeader("x-todo-contract-major", "1");
  if (path === "/openapi.json") {
    reply.writeHead(200, { "content-type": "application/json" });
    reply.end(document);
    return;
  }
  if (path === "/unknown-status") {
    reply.writeHead(418, { "content-type": "application/json" });
    reply.end("null");
    return;
  }
  if (path === "/unknown-media") {
    reply.writeHead(401, { "content-type": "text/plain" });
    reply.end("fixture refused");
    return;
  }
  if (path === "/refusal") {
    reply.writeHead(401, { "content-type": "application/json" });
    reply.end('{"_tag":"Unauthorized","exit_code":3}');
    return;
  }
  if (path === "/oversize-refusal") {
    reply.writeHead(401, { "content-type": "application/json" });
    hold(path, reply, '{"_tag":"Unauthorized","exit_code":3}');
    return;
  }
  if (path === "/redirect") {
    reply.writeHead(302, { location: "/clean" });
    reply.end();
    return;
  }
  if (path === "/wrong-media") {
    reply.writeHead(200, { "content-type": "application/json" });
    hold(path, reply, "null");
    return;
  }
  if (path === "/cut") {
    active.get("/broken")?.destroy();
    reply.writeHead(204);
    reply.end();
    return;
  }
  if (path === "/finish-held") {
    active.get("/held")?.end();
    reply.writeHead(204);
    reply.end();
    return;
  }
  if (path?.startsWith("/wait/")) {
    const target = path.slice("/wait".length);
    if (disconnected.has(target)) reply.end("disconnected");
    else waiters.set(target, reply);
    return;
  }

  reply.writeHead(200, {
    "content-type": "text/event-stream",
    ...(path !== "/missing-cache-control" && { "cache-control": "no-store" }),
  });
  if (path === "/clean") {
    reply.end(`${ready}${terminal}event: partial\ndata: 999\n`);
    return;
  }
  if (path === "/ready-object") {
    reply.end("event: ready\ndata: {}\n\n");
    return;
  }
  if (path === "/reload") {
    reply.end(
      ready +
        'event: reload\ndata: {"generation":"fixture-generation","seq":7}\n\n',
    );
    return;
  }
  if (path === "/operation-missing-event") {
    reply.end(
      'id: 1\nevent: operation\ndata: {"seq":1,"outcome":"committed"}\n\n',
    );
    return;
  }
  if (path === "/operation-missing-id") {
    reply.end(
      'event: operation\ndata: {"seq":1,"outcome":"committed","event":{"kind":"TaskCreated","title":"fixture Task"}}\n\n',
    );
    return;
  }
  if (path === "/unknown-event") {
    reply.end("event: other\ndata: null\n\n");
    return;
  }
  if (path === "/invalid-terminal") {
    reply.end(
      'event: effect/http-api/stream/failure\ndata: [{"_tag":"Fail","error":{"_tag":"Wrong"}}]\n\n',
    );
    return;
  }
  if (path === "/limit") hold(path, reply, `data: ${"8".repeat(30)}`);
  else if (path === "/malformed") hold(path, reply, "data: {\n\n");
  else hold(path, reply, ready);
});

server.listen(0, "127.0.0.1");
