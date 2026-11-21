import { makeFixture, makeStreamFixture } from "./router.ts";

const fixture = makeFixture();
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
