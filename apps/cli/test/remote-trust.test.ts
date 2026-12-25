// What a command remembers about a remote host, what it warns of, and how it waits. `lan` and `tailnet` lead nowhere,
// so the transport of these tests answers for them.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import {
  type RouteTransport,
  remoteOrigin,
  replaceRemoteHost,
} from "@todo/client-core";
import { canLinkFiles } from "../../../scripts/test-files.ts";
import { remoteServer } from "../src/remote-server.ts";
import {
  changeRemotes,
  readRemotes,
  readRests,
  remoteDatabase,
} from "../src/remote-store.ts";
import { remoteWaiting } from "../src/remote-waiting.ts";
import { remoteToken } from "../src/session-files.ts";
import {
  cleanups,
  host as fakeHost,
  type Home,
  lan,
  scratchHome,
  tailnet,
  todo,
  todoJson,
  todoProcess,
  token,
} from "./remote-home.ts";
import { transportPeer } from "./transport-peer.ts";

const desk = "0b0f4b7e-3c1d-4e5f-8a6b-7c8d9e0f1a2b";
const old = "a".repeat(40);
const next = "b".repeat(40);

type Answers = {
  up: { lan: boolean; https: boolean };
  build: string;
  host_id: string | undefined;
  sent: string[];
  request: (request: Request) => Response | Promise<Response>;
};

function network(over: Partial<Answers> = {}) {
  const state: Answers = {
    up: { lan: true, https: true },
    build: old,
    host_id: desk,
    sent: [],
    request: () => Response.json({}, { status: 404, headers }),
    ...over,
  };
  const transport: RouteTransport = async (request) => {
    const url = new URL(request.url);
    const https = url.protocol === "https:";
    if (!(https ? state.up.https : state.up.lan))
      throw Object.assign(new TypeError("refused"), { code: "ECONNREFUSED" });
    if (url.pathname === "/health")
      return Response.json(
        {
          service: "todo-server",
          contract: "0",
          build: state.build,
          contract_major: 1,
          ...(state.host_id !== undefined && { host_id: state.host_id }),
        },
        { headers },
      );
    state.sent.push(`${https ? "https" : "lan"} ${request.method}`);
    return state.request(request);
  };
  return { state, transport };
}
const headers = { "X-Todo-Contract-Major": "1" };

/** One command: a ladder of its own that is finished afterwards, as in the CLI. */
async function command(
  { directory }: Home,
  transport: RouteTransport,
  send?: Request,
) {
  const server = remoteServer({
    directory,
    name: "desk",
    options: {},
    transport,
  });
  try {
    await server.connect();
    if (send) await server.ladder.http(send).catch(() => {});
    return server.ladder.diagnostics().active;
  } finally {
    await server.close();
  }
}
const stored = ({ directory }: Home) => {
  const { name, routes, ...memory } = readRemotes(directory).remotes[0] ?? {};
  return memory;
};
const addDesk = (home: Home, ...routes: readonly string[]) =>
  todo(home, "remote", "add", "desk", ...routes);
const get = () => new Request(`${remoteOrigin}/auth/session`);

describe("who the host is", () => {
  it("is kept by a command that only reads, for a host with a plain HTTP route", async () => {
    const home = scratchHome();
    await addDesk(home, lan, tailnet);
    const { state, transport } = network();
    await command(home, transport);
    expect(stored(home)).toEqual({
      last_route: null,
      confirmed_host_id: desk,
      confirmed_build: old,
    });
    // An update of the host, read over HTTPS once, keeps the LAN route usable when HTTPS is down.
    state.build = next;
    await command(home, transport);
    expect(stored(home)).toMatchObject({ confirmed_build: next });
    state.up.https = false;
    expect(await command(home, transport)).toBe(lan);
    // Nothing changed, so nothing was written.
    const before = home.files();
    await command(home, transport);
    expect(home.files()).toEqual(before);
  });

  it("is not kept by such a command when every route proves its host", async () => {
    const home = scratchHome();
    await addDesk(home, tailnet);
    const before = home.files();
    await command(home, network().transport);
    expect(home.files()).toEqual(before);
  });

  it("may change during a sign-in, which then belongs to the new one", async () => {
    const home = scratchHome();
    await addDesk(home, lan, tailnet);
    const { state, transport } = network();
    await command(home, transport);
    // The database of the host was made anew, and the name of the host still leads to it over HTTPS.
    state.host_id = "9d2c1a55-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
    const server = remoteServer({
      directory: home.directory,
      name: "desk",
      options: {},
      transport,
    });
    cleanups.push(() => server.close());
    await server.connect();
    const saved: string[] = [];
    server.saveCredential(() => saved.push("own"));
    expect(stored(home)).toMatchObject({ confirmed_host_id: state.host_id });
    changeRemotes(home.directory, (hosts) => {
      const [remote] = hosts.remotes;
      if (!remote) throw new Error("No host");
      return replaceRemoteHost(hosts, { ...remote, confirmed_host_id: desk });
    });
    expect(() => server.saveCredential(() => saved.push("other"))).toThrow(
      "its credential was not stored",
    );
    expect(saved).toEqual(["own"]);
  });

  it("is never replaced by nothing", async () => {
    const home = scratchHome();
    await addDesk(home, lan, tailnet);
    const { state, transport } = network();
    await command(home, transport);
    state.host_id = undefined;
    state.build = next;
    await command(home, transport);
    expect(stored(home)).toMatchObject({
      confirmed_host_id: desk,
      confirmed_build: next,
    });
  });

  it.each([
    [
      "other routes",
      (home: Home) =>
        changeRemotes(home.directory, (hosts) => ({
          ...hosts,
          remotes: hosts.remotes.map((remote) => ({
            ...remote,
            routes: [lan, "https://den.example-tailnet.ts.net"],
          })),
        })),
    ],
    [
      "another identity",
      (home: Home) =>
        changeRemotes(home.directory, (hosts) => {
          const [remote] = hosts.remotes;
          if (!remote) throw new Error("No host");
          return replaceRemoteHost(hosts, {
            ...remote,
            confirmed_host_id: "9d2c1a55-6e7f-4a8b-9c0d-1e2f3a4b5c6d",
          });
        }),
    ],
  ])(
    "is not stored under a host that has %s by then",
    async (_what, change) => {
      const home = scratchHome();
      await addDesk(home, lan, tailnet);
      const { transport } = network();
      const server = remoteServer({
        directory: home.directory,
        name: "desk",
        options: {},
        transport,
      });
      cleanups.push(() => server.close());
      change(home);
      const before = readFileSync(home.file, "utf8");
      await server.connect();
      expect(readFileSync(home.file, "utf8")).toBe(before);
    },
  );
});

describe("a route that fails its requests", () => {
  const halfDead = () =>
    network({
      request(request) {
        if (request.url.startsWith(lan))
          throw Object.assign(new TypeError("reset"), { code: "ECONNRESET" });
        return Response.json({}, { status: 404, headers });
      },
    });

  it("comes last for the commands of the next minute", async () => {
    const home = scratchHome();
    await addDesk(home, lan, tailnet);
    const { state, transport } = halfDead();
    await command(home, transport, get());
    await command(home, transport, get());
    expect(state.sent.splice(0)).toEqual([
      "lan GET",
      "https GET",
      "lan GET",
      "https GET",
    ]);
    expect(readRests(home.directory, "desk")[lan]?.until).toBeGreaterThan(
      Date.now() + 50_000,
    );
    await command(home, transport, get());
    expect(state.sent).toEqual(["https GET"]);
    expect(
      readdirSync(home.directory).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);

    await todo(home, "remote", "remove", "desk");
    expect(
      readdirSync(home.directory).filter((name) => name.includes("cooldown")),
    ).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "costs a command nothing but time when that cannot be kept",
    async () => {
      const home = scratchHome();
      await addDesk(home, lan, tailnet);
      const { transport } = halfDead();
      await command(home, transport);
      chmodSync(home.directory, 0o500);
      cleanups.push(() => chmodSync(home.directory, 0o700));
      expect(await command(home, transport, get())).toBe(tailnet);
      expect(await command(home, transport, get())).toBe(tailnet);
      expect(readRests(home.directory, "desk")).toEqual({});
    },
  );

  it.skipIf(!canLinkFiles)("is read from a damaged file as nothing", () => {
    const { directory } = scratchHome();
    mkdirSync(directory, { mode: 0o700 });
    writeFileSync(`${remoteDatabase(directory, "desk")}.cooldown.json`, "{");
    expect(readRests(directory, "desk")).toEqual({});
  });
});

describe("the warnings", () => {
  it("say what a plain HTTP route cannot do, when it is added and in the list", async () => {
    const home = scratchHome();
    const added = await addDesk(home, lan, tailnet);
    const listed = await todo(home, "remote", "list");
    for (const { stderr } of [added, listed]) {
      expect(stderr).toContain(`Direct LAN ${lan} is not encrypted`);
      expect(stderr).toContain("pretends to be the host");
      expect(stderr).toContain("Prefer an Access Token");
      expect(stderr).not.toContain(tailnet);
    }
  });

  it("say that a new route gets the stored credential", async () => {
    const home = scratchHome();
    await addDesk(home, tailnet);
    const plain = await todo(home, "remote", "route", "add", "desk", lan);
    expect(plain.exitCode).toBe(0);
    expect(plain.stderr).toContain("is not encrypted");
    expect(plain.stderr).toContain(
      "the credential stored for desk is sent over this route too",
    );
    const proving = await todo(
      home,
      ...["remote", "route", "add", "desk", "https://den.example.com"],
    );
    expect(proving.stderr).toContain("must lead to the same Todo server");
    expect(proving.stderr).not.toContain("is not encrypted");
  });
});

it.each([["--db", ""], ["--db="]])(
  "refuses an empty database name: %s",
  async (...db) => {
    const home = scratchHome();
    const refused = await todoJson(home, "list", ...db);
    expect(refused).toMatchObject({
      exitCode: 2,
      json: {
        code: "invalid_args",
        message: "--db must name a database file",
      },
    });
    expect(existsSync(home.directory)).toBe(false);
  },
);

describe("remote status", () => {
  it("fails when the credential could not be checked, although a route answers", async () => {
    const home = scratchHome();
    const server = await fakeHost(({ path }) =>
      path === "/auth/session" ? ("close" as never) : undefined,
    );
    await addDesk(home, server.origin);
    remoteToken(remoteDatabase(home.directory, "desk")).save(token);
    const status = await todoJson(home, "remote", "status");
    expect(status).toMatchObject({
      exitCode: 1,
      json: {
        active: server.origin,
        auth: "unknown",
        problem: expect.stringContaining("Could not reach"),
      },
    });
    const text = await todo(home, "remote", "status");
    expect(text.stdout).toContain("credential: not checked");
    expect(text.stdout).toContain("problem: Could not reach");
  });

  it("still reports the routes when the stored credential cannot be read", async () => {
    const home = scratchHome();
    const server = await fakeHost();
    await addDesk(home, server.origin);
    const credentials = `${remoteDatabase(home.directory, "desk")}.credentials`;
    writeFileSync(credentials, "not a folder", { mode: 0o600 });
    const status = await todoJson(home, "remote", "status");
    expect(status).toMatchObject({
      exitCode: 1,
      json: {
        active: server.origin,
        routes: [{ state: "reachable" }],
        problem: expect.stringContaining("Session directory"),
      },
    });
  });
});

describe("a slow host", () => {
  it("is named on stderr after two seconds, once, and not in a quick command", async () => {
    const said: string[] = [];
    const waiting = remoteWaiting("desk", {
      afterMs: 20,
      say: (text) => said.push(text),
    });
    await waiting.during(Promise.resolve());
    const slow = () =>
      waiting.during(new Promise((resolve) => setTimeout(resolve, 60)));
    await Promise.all([slow(), slow()]);
    await slow();
    expect(said).toEqual(["Waiting for desk…\n"]);
  });

  it.skipIf(process.platform === "win32").each([
    ["list", "Stopped waiting for desk."],
    ["add", "desk may have saved the change."],
  ])(
    "lets a person stop %s with a text",
    async (name, text) => {
      const home = scratchHome();
      const waits = Promise.withResolvers<void>();
      const server = await transportPeer(({ path }) => {
        if (path === "/health")
          return {
            service: "todo-server",
            contract: "0",
            build: old,
            contract_major: 1,
          };
        if (path === "/profiles" && name === "add")
          return [
            {
              id: "work",
              name: "work",
              created_at: "2030-01-01T00:00:00Z",
              updated_at: "2030-01-01T00:00:00Z",
              open_task_count: 0,
              inbox_task_count: 0,
            },
          ];
        waits.resolve();
        return "silent";
      });
      cleanups.push(server.close);
      await addDesk(home, server.origin);
      remoteToken(remoteDatabase(home.directory, "desk")).save(token);
      const { child, written, done } = todoProcess(home, [
        ...[name, ...(name === "add" ? ["Buy milk"] : [])],
        ...["--profile", "work", "--remote", "desk"],
      ]);
      await waits.promise;
      const deadline = Date.now() + 10_000;
      while (!written.stderr.includes("Waiting") && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 20));
      child.kill("SIGINT");
      const { exitCode, stderr } = await done;
      expect(stderr).toContain("Waiting for desk…");
      expect(stderr).toContain(text);
      expect(exitCode).toBe(130);
    },
    30_000,
  );
});

it("ends a command at once although a request of it still waits", async () => {
  const home = scratchHome();
  await addDesk(home, tailnet);
  const { transport } = network({ request: () => new Promise(() => {}) });
  const server = remoteServer({
    directory: home.directory,
    name: "desk",
    options: {},
    transport,
  });
  await server.connect();
  const pending = server.ladder.http(get()).catch(() => "ended");
  await server.close();
  await expect(pending).resolves.toBe("ended");
});
