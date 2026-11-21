import document from "@todo/contract/openapi.json" with { type: "text" };
import { Schema } from "effect";
import { makeFixture, makeStreamFixture } from "./router.ts";

const documentBytes = new TextEncoder().encode(
  Schema.decodeUnknownSync(Schema.String)(document),
);
const fixture = makeFixture(undefined, documentBytes);
const stream = makeStreamFixture();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => fixture.handler(request),
});
const streamServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => stream.handler(request),
});
console.log(
  JSON.stringify({ port: server.port, streamPort: streamServer.port }),
);

process.once("SIGTERM", async () => {
  await Promise.all([
    server.stop(true),
    streamServer.stop(true),
    fixture.dispose(),
    stream.dispose(),
  ]);
});
