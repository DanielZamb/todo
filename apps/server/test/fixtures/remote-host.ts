import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect } from "@effect/vitest";
import type { RouteTransport } from "@todo/client-core";
import { ProfileId } from "@todo/domain";
import { createScratchDirectory } from "../../../../scripts/scratch-directory.ts";
import { provision } from "./discover-http.ts";
import { launchServer } from "./packaged-process.ts";
import { routeForwarder } from "./route-forwarder.ts";

export const serverBinary = process.env.TODO_HTTP_TEST_SERVER ?? "";
export const cliBinary = process.env.TODO_CLI_TEST_BINARY ?? "";
export const lan = "http://192.168.1.20:4311";
export const tailnet = "https://host.example-tailnet.ts.net";
export const work = ProfileId.make("work");

export const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  const failures: unknown[] = [];
  // Every one runs, so that a server that ended badly does not leave its folder behind.
  for (const cleanup of cleanups.splice(0).reverse())
    try {
      await cleanup();
    } catch (error) {
      failures.push(error);
    }
  if (failures.length > 0) throw failures[0];
});

/** A compiled server with a Profile, behind two addresses that can fail. */
export async function remoteHost() {
  const scratch = createScratchDirectory("m10-routes-");
  cleanups.push(scratch.remove);
  const server = launchServer(serverBinary, scratch.path, {
    TODO_ALLOWED_HOSTS:
      "192.168.1.20:4311, https://host.example-tailnet.ts.net",
  });
  cleanups.push(server.stop);
  const { port } = await server.ready;
  const passphrase = randomBytes(24).toString("base64url");
  const socket = join(scratch.path, ".todo", "todo.db.sock");
  expect(
    await provision(socket, { kind: "init", profile: "work", passphrase }),
  ).toMatchObject({ kind: "initialized" });
  const direct = await routeForwarder(port);
  const serve = await routeForwarder(port);
  cleanups.push(direct.down, serve.down);
  return { scratch, server, port, passphrase, direct, serve };
}

/** The real names, sent to ports of this computer with the Host header that each of them would carry. */
export const transportTo =
  (
    ports: Readonly<Record<string, { readonly port: number }>>,
  ): RouteTransport =>
  async (request, route) => {
    const url = new URL(request.url);
    expect(url.origin).toBe(route.url);
    const target = ports[route.url];
    if (!target) throw new Error(`No port stands for ${route.url}`);
    const headers = new Headers(request.headers);
    headers.set("host", url.host);
    const body = await request.arrayBuffer();
    return fetch(
      `http://127.0.0.1:${target.port}${url.pathname}${url.search}`,
      {
        method: request.method,
        headers,
        signal: request.signal,
        redirect: "error",
        // As the client does it: on a connection that is open already, a write that finds it closed may have arrived.
        ...(request.method !== "GET" && {
          keepalive: false,
          protocol: "http1.1",
        }),
        ...(body.byteLength > 0 && { body }),
      },
    );
  };

export async function until(
  what: string,
  check: () => boolean,
  detail: () => unknown = () => "",
) {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > deadline)
      throw new Error(`Never happened: ${what} ${JSON.stringify(detail())}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** The compiled CLI with a home folder of its own. None of the secrets may appear in what it prints. */
export function cliIn(folder: string) {
  const home = join(folder, "client");
  const tmp = join(home, "tmp");
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const secrets: string[] = [];
  async function todo(
    args: readonly string[],
    input = "",
    env: Readonly<Record<string, string>> = {},
  ) {
    // Without this check a slip in the test could reach the server of whoever runs it.
    if (args[0] !== "remote" && !args.includes("--remote"))
      throw new Error("Name the remote host");
    const child = spawn(cliBinary, [...args], {
      cwd: home,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        USERPROFILE: home,
        TMPDIR: tmp,
        ...env,
      },
      stdio: "pipe",
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.stdin.end(input);
    const status = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    for (const secret of secrets) expect(stdout + stderr).not.toContain(secret);
    return { status, stdout, stderr };
  }
  return { home, todo, secrets };
}
