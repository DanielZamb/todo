// The compiled programs against the failures that a route can hide: a stranger at the LAN address, an address that
// passes its health check and swallows the rest, a proxy that would read the credential, and a stream gone silent.
import { existsSync, readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  request as nodeRequest,
  type ServerResponse,
} from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  createClient,
  createRouteLadder,
  type RouteMemory,
  remoteOrigin,
} from "@todo/client-core";
import { isPrivate } from "../../../scripts/test-files.ts";
import { launchServer } from "./fixtures/packaged-process.ts";
import {
  cleanups,
  cliBinary,
  cliIn,
  lan,
  remoteHost,
  serverBinary,
  tailnet,
  transportTo,
  work,
} from "./fixtures/remote-host.ts";

type Answer = (request: IncomingMessage, response: ServerResponse) => void;

/** An address that keeps a record of what reached it. */
async function recording(answer: Answer) {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(
      `${request.method} ${request.url} ${request.headers.authorization ? "with a credential" : "bare"}`,
    );
    answer(request, response);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error();
  return { seen, port: address.port, cut: () => server.closeAllConnections() };
}

async function signIn({ port, passphrase }: Host) {
  const answer = await fetch(`http://127.0.0.1:${port}/auth/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passphrase }),
  });
  return ((await answer.json()) as { credential: string }).credential;
}
type Host = Pick<Awaited<ReturnType<typeof remoteHost>>, "port" | "passphrase">;

const health = async (port: number) =>
  (await (await fetch(`http://127.0.0.1:${port}/health`)).json()) as {
    host_id: string;
    build: string;
  };

const forwardTo =
  (port: number): Answer =>
  (request, response) => {
    const { method, headers, url: path } = request;
    const onward = nodeRequest(
      { host: "127.0.0.1", port, method, path, headers },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );
    onward.once("error", () => response.destroy());
    request.pipe(onward);
  };

/** Passes on health checks, takes everything else and never answers it. */
const halfDead = (port: number) => {
  const pass = forwardTo(port);
  return recording((request, response) => {
    if (request.url === "/health") pass(request, response);
  });
};

describe.skipIf(!serverBinary)("who a compiled server is", () => {
  it("keeps one host id for its database and never sends a credential to another", {
    timeout: 60_000,
  }, async () => {
    const host = await remoteHost();
    const first = await health(host.port);
    expect(first.host_id).toMatch(/^[0-9a-f-]{36}$/u);
    const file = join(host.scratch.path, ".todo", "todo.db.host-id");
    expect(readFileSync(file, "utf8").trim()).toBe(first.host_id);
    expect(isPrivate(file)).toBe(true);
    await host.server.stop();
    const again = launchServer(serverBinary, host.scratch.path, {
      TODO_ALLOWED_HOSTS:
        "192.168.1.20:4311, https://host.example-tailnet.ts.net",
    });
    cleanups.push(again.stop);
    const { port } = await again.ready;
    expect(await health(port)).toEqual(first);

    // Another computer with the same release, at the address that the host had at home.
    const neighbour = await remoteHost();
    const other = await health(neighbour.port);
    expect(other.build).toBe(first.build);
    expect(other.host_id).not.toBe(first.host_id);
    const stranger = await recording(forwardTo(neighbour.port));
    const atHome = await recording(forwardTo(port));
    const serve = await recording(forwardTo(port));

    let memory: RouteMemory | undefined;
    const ladderTo = (lanPort: number, servePort: number) => {
      const ladder = createRouteLadder({
        routes: [lan, tailnet],
        ...(memory && { memory }),
        remember: (next) => {
          memory = next;
        },
        transport: transportTo({
          [lan]: { port: lanPort },
          [tailnet]: { port: servePort },
        }),
      });
      cleanups.push(ladder.close);
      return ladder;
    };
    const read = (ladder: ReturnType<typeof ladderTo>) =>
      createClient({ baseUrl: remoteOrigin, http: ladder.http })
        .setScope({ credential: "tok_window", profile: null })
        .request((api) => api.reads.profiles({ query: {} }))
        .then(
          () => "accepted",
          (error: { status?: number; code?: string }) =>
            error.status ?? error.code,
        );
    const nowhere = await recording((_request, response) => response.destroy());

    // A first contact without HTTPS sends nothing, whoever answers.
    expect(await read(ladderTo(atHome.port, nowhere.port))).toBe(
      "server_required",
    );
    expect(atHome.seen).toEqual(["GET /health bare"]);

    expect(await read(ladderTo(atHome.port, serve.port))).toBe(401);
    expect(memory).toMatchObject({ confirmed_host_id: first.host_id });
    const away = ladderTo(stranger.port, nowhere.port);
    expect(await read(away)).toBe("server_required");
    expect(away.diagnostics().routes[0]?.check).toMatchObject({
      state: "failed",
      code: "different_server",
    });
    expect(new Set(stranger.seen)).toEqual(new Set(["GET /health bare"]));
  });

  it("must say so again after two seconds, and at once after a stream broke", {
    timeout: 60_000,
  }, async () => {
    const host = await remoteHost();
    const neighbour = await remoteHost();
    const credential = await signIn(host);
    const authorization = `Bearer ${credential}`;
    const serve = await recording(forwardTo(host.port));
    // The computer changes to a network where the same address belongs to the neighbour.
    for (const leaves of ["quietly", "in the middle of a stream"]) {
      let answers = forwardTo(host.port);
      const address = await recording((request, response) =>
        answers(request, response),
      );
      const ladder = createRouteLadder({
        routes: [lan, tailnet],
        transport: transportTo({ [lan]: address, [tailnet]: serve }),
      });
      cleanups.push(ladder.close);
      const ask = (path: string) =>
        ladder.http(
          new Request(`${remoteOrigin}${path}`, { headers: { authorization } }),
        );
      await ladder.connect({ complete: true });
      expect((await ask("/profiles")).status).toBe(200);
      expect(address.seen).toContain("GET /profiles with a credential");

      if (leaves === "quietly") {
        answers = forwardTo(neighbour.port);
        await new Promise((resolve) => setTimeout(resolve, 2_100));
      } else {
        const stream = (await ask(`/profiles/${work}/patches`)).body;
        const reader = stream?.getReader();
        if (!reader) throw new Error("The stream has no body");
        await reader.read();
        answers = forwardTo(neighbour.port);
        address.cut();
        const ended = async () => {
          while (!(await reader.read()).done);
        };
        await ended().catch(() => {});
      }
      address.seen.length = 0;
      expect((await ask("/profiles")).status, leaves).toBe(200);
      expect(new Set(address.seen), leaves).toEqual(
        new Set(["GET /health bare"]),
      );
    }
  });

  it("says that a quiet stream is alive", { timeout: 60_000 }, async () => {
    const host = await remoteHost();
    const credential = await signIn(host);
    const stop = new AbortController();
    cleanups.push(() => stop.abort());
    const stream = await fetch(
      `http://127.0.0.1:${host.port}/profiles/${work}/patches`,
      {
        headers: { authorization: `Bearer ${credential}` },
        signal: stop.signal,
      },
    );
    expect(stream.headers.get("x-todo-stream-heartbeat-seconds")).toBe("15");
    const reader = stream.body?.getReader();
    if (!reader) throw new Error("The stream has no body");
    const text = new TextDecoder();
    let received = "";
    while (!received.includes("\n\n"))
      received += text.decode((await reader.read()).value, { stream: true });
    expect(received).toContain("event: bootstrap");
    const quietFrom = performance.now();
    const beat = text.decode((await reader.read()).value, { stream: true });
    expect(beat).toMatch(/^:/u);
    const seconds = (performance.now() - quietFrom) / 1000;
    expect(seconds).toBeGreaterThan(13);
    expect(seconds).toBeLessThan(18);
  });
});

describe.skipIf(!serverBinary || !cliBinary)(
  "todo over a route that fails halfway",
  () => {
    it("moves on from an address that only passes its health check, and stays away for a minute", {
      timeout: 120_000,
    }, async () => {
      const host = await remoteHost();
      const { home, todo, secrets } = cliIn(host.scratch.path);
      secrets.push(host.passphrase);
      const good = `http://127.0.0.1:${host.serve.port}`;
      const remote = ["--remote", "desk", "--profile", "work"];
      const run = async (args: readonly string[], input?: string) => {
        const from = performance.now();
        const { status, stdout, stderr } = await todo(
          [...args, "--format", "json"],
          input,
        );
        expect(status, `${args.join(" ")}\n${stdout}${stderr}`).toBe(0);
        return {
          json: JSON.parse(stdout),
          stderr,
          seconds: (performance.now() - from) / 1000,
        };
      };
      await run(["remote", "add", "desk", good]);
      await run(
        ["login", "--password-stdin", ...remote],
        `${host.passphrase}\n`,
      );
      await run(["add", "Buy milk", ...remote]);
      const bad = await halfDead(host.port);
      await run([
        "remote",
        "route",
        "add",
        "desk",
        `http://127.0.0.1:${bad.port}`,
        "--position",
        "1",
      ]);
      bad.seen.length = 0;

      const first = await run(["list", ...remote]);
      expect(first.json.tasks).toHaveLength(1);
      expect(bad.seen.some((line) => line.includes("with a credential"))).toBe(
        true,
      );
      expect(first.stderr).toContain("Waiting for desk");
      expect(first.seconds).toBeLessThan(25);
      expect(existsSync(join(home, ".todo", "remote-desk.cooldown.json"))).toBe(
        true,
      );

      // The next commands know it, and a change is sent once, to the address that works.
      bad.seen.length = 0;
      const second = await run(["add", "Call the bank", ...remote]);
      const third = await run(["list", ...remote]);
      expect(third.json.tasks).toHaveLength(2);
      expect(second.seconds + third.seconds).toBeLessThan(6);
      expect(new Set(bad.seen)).toEqual(new Set(["GET /health bare"]));
      const status = await run(["remote", "status", "desk"]);
      expect(status.json.active).toBe(good);
      expect(status.json.routes[0]).toHaveProperty("avoided_until");
    });

    it("sends nothing to the proxy of the shell for an address without encryption", {
      timeout: 60_000,
    }, async () => {
      const host = await remoteHost();
      const { todo, secrets } = cliIn(host.scratch.path);
      secrets.push(host.passphrase);
      const proxy = await recording((_request, response) =>
        response.writeHead(502).end(),
      );
      const url = `http://127.0.0.1:${proxy.port}`;
      const env = { HTTP_PROXY: url, http_proxy: url, ALL_PROXY: url };
      const remote = ["--remote", "desk", "--profile", "work"];
      for (const [args, input] of [
        [["remote", "add", "desk", `http://127.0.0.1:${host.direct.port}`]],
        [["login", "--password-stdin", ...remote], `${host.passphrase}\n`],
        [["add", "Buy milk", ...remote]],
        [["list", ...remote]],
      ] as const) {
        const { status, stderr } = await todo(args, input, env);
        expect(status, `${args.join(" ")}\n${stderr}`).toBe(0);
      }
      expect(proxy.seen).toEqual([]);
    });
  },
);
