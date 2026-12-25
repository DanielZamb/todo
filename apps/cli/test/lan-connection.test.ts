import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { connect, createServer as createSocketServer } from "node:net";
import { join } from "node:path";
import { afterEach, expect, it } from "@effect/vitest";
import { createRouteLadder, remoteOrigin } from "@todo/client-core";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

it("never gives an http: request to a proxy, and still uses one for https:", async () => {
  const listen = async (server: ReturnType<typeof createServer>) => {
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    cleanups.push(() => {
      server.closeAllConnections();
      server.close();
    });
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error();
    return `http://127.0.0.1:${address.port}`;
  };
  const heard: string[] = [];
  const host = await listen(
    createServer((request, response) => {
      heard.push(`${request.url} ${request.headers.authorization}`);
      response.end("host");
    }),
  );
  const captured: string[] = [];
  const proxyServer = createServer((request, response) => {
    captured.push(`${request.method} ${request.url}`);
    response.end("proxy");
  });
  proxyServer.on("connect", (request, socket) => {
    captured.push(`CONNECT ${request.url}`);
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  const proxy = await listen(proxyServer);
  // The proxy answers when it is asked, so an empty list means that nobody did.
  await new Promise<void>((resolve, reject) => {
    const socket = connect(Number(new URL(proxy).port), "127.0.0.1", () =>
      socket.end("GET http://control.invalid/ HTTP/1.0\r\n\r\n"),
    );
    socket.on("data", () => {});
    socket.once("close", () => resolve());
    socket.once("error", reject);
  });
  expect(captured.splice(0)).toEqual(["GET http://control.invalid/"]);

  const scratch = createScratchDirectory("cli-proxy-");
  cleanups.push(scratch.remove);
  const script = `
    import { fetchHttp } from ${JSON.stringify(join(import.meta.dirname, "../../../packages/client-core/src/http.ts"))};
    const ask = async (url, fresh) =>
      fetchHttp(new Request(url, { headers: { Authorization: "Bearer lan" } }), fresh)
        .then((response) => response.text(), () => "failed");
    console.log(JSON.stringify([
      await ask(${JSON.stringify(`${host}/read`)}, false),
      await ask(${JSON.stringify(`${host}/write`)}, true),
      await ask("https://desk.example-tailnet.invalid/read", false),
    ]));`;
  const child = spawn(process.execPath, ["--no-install", "-e", script], {
    cwd: scratch.path,
    env: {
      PATH: "/usr/bin:/bin",
      HOME: scratch.path,
      USERPROFILE: scratch.path,
      TMPDIR: scratch.path,
      HTTP_PROXY: proxy,
      http_proxy: proxy,
      HTTPS_PROXY: proxy,
      https_proxy: proxy,
      ALL_PROXY: proxy,
      all_proxy: proxy,
    },
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  await new Promise((resolve) => child.once("close", resolve));
  expect(JSON.parse(output)).toEqual(["host", "host", expect.any(String)]);
  expect(heard).toEqual(["/read Bearer lan", "/write Bearer lan"]);
  expect(captured).toEqual(["CONNECT desk.example-tailnet.invalid:443"]);
}, 30_000);

it("sends a write on a connection of its own", async () => {
  const seen: string[] = [];
  let count = 0;
  const server = createSocketServer((socket) => {
    count += 1;
    const id = count;
    socket.on("error", () => {});
    socket.on("data", (data) => {
      const line = String(data).split(" ").slice(0, 2).join(" ");
      if (!/^(?:GET|POST)/u.test(line)) return;
      seen.push(`${line} on ${id}`);
      const body = JSON.stringify(
        line.includes("health")
          ? {
              service: "todo-server",
              contract: "0",
              build: "a".repeat(40),
              contract_major: 1,
            }
          : {},
      );
      socket.write(
        `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nX-Todo-Contract-Major: 1\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
      );
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  cleanups.push(() => server.close());
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error();
  const ladder = createRouteLadder({
    routes: [`http://127.0.0.1:${address.port}`],
  });
  cleanups.push(ladder.close);
  await ladder.connect();
  // The probe's connection is idle and could be used again.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const response = await ladder.http(
    new Request(`${remoteOrigin}/profiles/work/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
  );
  await response.text();
  expect(seen).toEqual(["GET /health on 1", "POST /profiles/work/tasks on 2"]);
});
