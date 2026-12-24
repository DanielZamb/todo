// The compiled server behind two addresses, as a remote host is: a LAN address and Tailscale Serve. The real client
// and the compiled CLI use it while the addresses fail and return, and no acknowledged change may be lost or doubled.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import {
  createClient,
  createRouteLadder,
  type RouteTransport,
  remoteOrigin,
} from "@todo/client-core";
import { ProfileId } from "@todo/domain";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import { provision } from "./fixtures/discover-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";
import { routeForwarder } from "./fixtures/route-forwarder.ts";

const serverBinary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const cliBinary = process.env.TODO_CLI_TEST_BINARY ?? "";
const lan = "http://192.168.1.20:4311";
const tailnet = "https://host.example-tailnet.ts.net";
const work = ProfileId.make("work");

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function remoteHost() {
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
  return { scratch, port, passphrase, direct, serve };
}

type Host = Awaited<ReturnType<typeof remoteHost>>;

/** The two real names, sent to the two forwarders with the Host header that each of them would carry. */
const transportTo =
  ({ direct, serve }: Host): RouteTransport =>
  async (request, route) => {
    const url = new URL(request.url);
    expect(url.origin).toBe(route.url);
    const { port } = route.url === lan ? direct : serve;
    const headers = new Headers(request.headers);
    headers.set("host", url.host);
    const body = await request.arrayBuffer();
    return fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      signal: request.signal,
      redirect: "error",
      ...(body.byteLength > 0 && { body }),
    });
  };

async function until(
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

describe.skipIf(!serverBinary)("a remote host behind two routes", () => {
  it("fails over, returns to the LAN and keeps every change", {
    timeout: 60_000,
  }, async () => {
    const host = await remoteHost();
    const ladder = createRouteLadder({
      routes: [lan, tailnet],
      transport: transportTo(host),
      timings: {
        directTimeoutMs: 400,
        tunnelTimeoutMs: 1_000,
        graceMs: 100,
        writeFreshMs: 50,
        watchMs: 150,
        stallMs: 150,
        retryMs: 20,
      },
    });
    cleanups.push(ladder.close);
    const active = () =>
      ladder.diagnostics().routes.find((route) => route.active)?.label;
    const client = createClient({ baseUrl: remoteOrigin, http: ladder.http });
    const { credential } = await client
      .setScope({ credential: null, profile: null })
      .request((api) =>
        api.signIn.signIn({ payload: { passphrase: host.passphrase } }),
      );
    const sync = client.syncProfile({ credential, profile: work });
    cleanups.push(sync.stop);
    await until("the first Bootstrap", () => sync.getScope() !== null);
    expect(active()).toBe("Direct LAN");

    const acknowledged = new Map<string, string>();
    const failures: string[] = [];
    let writing = true;
    let written = 0;
    const writer = (async () => {
      while (writing) {
        const title = `change ${written++}`;
        try {
          const receipt = await sync.getScope()?.request((api, profile) =>
            api.tasks.create({
              params: { profile },
              payload: { title, external_id: title },
            }),
          );
          if (receipt) acknowledged.set(title, receipt.id);
        } catch (error) {
          failures.push(
            `${title}: ${(error as { code?: string }).code ?? String(error)}`,
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    })();
    const more = async (count: number) => {
      const goal = acknowledged.size + count;
      await until(
        `${count} more changes`,
        () => acknowledged.size >= goal,
        () => ({ acknowledged: acknowledged.size, failures }),
      );
    };

    await more(20);
    await host.direct.down();
    await more(20);
    expect(active()).toBe("Tailscale Serve");
    expect(ladder.diagnostics().routes[0]?.check).toMatchObject({
      state: "failed",
      code: "unreachable",
    });
    await host.direct.up();
    await until("the return to the LAN", () => active() === "Direct LAN");
    await more(20);

    // The computer leaves the LAN without a word: connections stay open and answer nothing.
    host.direct.silence();
    await until("the second failover", () => active() === "Tailscale Serve");
    await more(20);
    await host.direct.up();
    await until("the second return", () => active() === "Direct LAN");
    await more(20);
    writing = false;
    await writer;

    // Only a request that was on its way when its connection broke may have an unknown outcome.
    expect(failures.length).toBeLessThanOrEqual(2);
    for (const failure of failures)
      expect(failure).toMatch(/: write_outcome_unknown$/u);

    // The feed followed every change of route and holds each acknowledged Task once.
    const last = [...acknowledged.values()].at(-1) ?? "";
    await until(
      "the last change in the feed",
      () =>
        [...(sync.getSnapshot()?.tasks.keys() ?? [])].some(
          (id) => id === last,
        ) && sync.getConnectionState() === "connected",
    );
    const titles = [...(sync.getSnapshot()?.tasks.values() ?? [])].map(
      ({ title }) => title,
    );
    expect(new Set(titles).size).toBe(titles.length);
    for (const title of acknowledged.keys()) expect(titles).toContain(title);
    const unknown = new Set(failures.map((line) => line.split(":")[0]));
    for (const title of titles)
      expect(acknowledged.has(title) || unknown.has(title)).toBe(true);

    // The expected Version still guards an edit that goes over another route.
    const task = [...(sync.getSnapshot()?.tasks.values() ?? [])][0];
    if (!task) throw new Error("No Task");
    const edit = (title: string) =>
      sync.getScope()?.request((api, profile) =>
        api.tasks.edit({
          params: { profile, task: task.id },
          payload: { from_version: task.version, changes: { title } },
        }),
      );
    await edit("edited over the LAN");
    await host.direct.down();
    await expect(edit("edited from an old Version")).rejects.toMatchObject({
      body: { _tag: "Conflict", latest: { title: "edited over the LAN" } },
    });
  });

  it("names a host that the server was not told to accept", {
    timeout: 30_000,
  }, async () => {
    const host = await remoteHost();
    const other = "http://192.168.1.21:4311";
    const ladder = createRouteLadder({
      routes: [other, tailnet],
      transport: transportTo(host),
    });
    cleanups.push(ladder.close);
    const { route } = await ladder.connect({ complete: true });
    expect(route.url).toBe(tailnet);
    expect(ladder.diagnostics().routes[0]).toMatchObject({
      url: other,
      check: { state: "failed", code: "host_not_allowed" },
    });
  });
});

describe.skipIf(!serverBinary || !cliBinary)(
  "todo against a remote host",
  () => {
    it("runs the everyday commands over whichever route answers", {
      timeout: 120_000,
    }, async () => {
      const host = await remoteHost();
      const home = join(host.scratch.path, "client");
      const tmp = join(home, "tmp");
      mkdirSync(tmp, { recursive: true, mode: 0o700 });
      const stored = join(home, ".todo");
      const secrets = [host.passphrase];
      const todo = async (args: readonly string[], input = "") => {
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
        for (const secret of secrets)
          expect(stdout + stderr).not.toContain(secret);
        return { status, stdout, stderr };
      };
      const ok = async (args: readonly string[], input?: string) => {
        const { status, stdout, stderr } = await todo(
          [...args, "--format", "json"],
          input,
        );
        expect(status, `${args.join(" ")}\n${stdout}${stderr}`).toBe(0);
        return JSON.parse(stdout);
      };
      const remote = ["--remote", "desk", "--profile", "work"];
      const first = `http://127.0.0.1:${host.direct.port}`;
      const second = `http://127.0.0.1:${host.serve.port}`;

      await ok(["remote", "add", "desk", first, second]);
      expect(readdirSync(home).sort()).toEqual([".todo", "tmp"]);
      expect(isPrivate(join(stored, "remotes.json"))).toBe(true);
      await ok(
        ["login", "--password-stdin", ...remote],
        `${host.passphrase}\n`,
      );
      const credentials = join(stored, "remote-desk.credentials");
      expect(isPrivate(credentials)).toBe(true);
      for (const file of readdirSync(credentials)) {
        expect(isPrivate(join(credentials, file))).toBe(true);
        const found = /ses_[0-9a-f]{64}/u.exec(
          readFileSync(join(credentials, file), "utf8"),
        );
        if (found) secrets.push(found[0]);
      }
      expect(secrets).toHaveLength(2);

      const status = async () =>
        (await ok(["remote", "status", "desk"])).active;
      expect(await status()).toBe(first);
      const added = await ok(["add", "over the first route", ...remote]);
      await host.direct.down();
      expect(await status()).toBe(second);
      await ok(["add", "over the second route", ...remote]);
      await host.direct.up();
      expect(await status()).toBe(first);

      const id: string = added.task.id;
      await ok([
        "edit",
        id,
        "--title",
        "edited",
        "--expected-version",
        "1",
        ...remote,
      ]);
      const stale = await todo([
        "edit",
        id,
        "--title",
        "stale",
        "--expected-version",
        "1",
        ...remote,
      ]);
      expect(stale.status).toBe(4);
      await ok(["done", id, "--expected-version", "2", ...remote]);
      const { tasks } = await ok(["list", ...remote]);
      expect(tasks.map(({ title }: { title: string }) => title).sort()).toEqual(
        ["edited", "over the second route"],
      );
      await ok(["graph", ...remote]);

      // An Access Token made on the host works without the passphrase.
      const issued = await ok(["token", "issue", "laptop", ...remote]);
      secrets.push(issued.credential);
      await ok(["logout", ...remote]);
      expect((await todo(["list", ...remote])).status).toBe(3);
      await ok(["remote", "token", "desk"], `${issued.credential}\n`);
      expect((await ok(["list", ...remote])).tasks).toHaveLength(2);

      await host.direct.down();
      await host.serve.down();
      const cut = await todo(["add", "nowhere to go", ...remote]);
      expect(cut.status).toBe(1);
      expect(cut.stderr + cut.stdout).toContain("server_required");
      expect((await todo(["remote", "status", "desk"])).status).toBe(1);
      await ok(["remote", "remove", "desk"]);
      expect(existsSync(credentials)).toBe(false);
      // Nothing was started or opened on this computer.
      expect(
        readdirSync(stored).filter((name) => name.startsWith("todo.db")),
      ).toEqual([]);
    });
  },
);
