import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import { runCli } from "../src/program.ts";
import { remoteDatabase } from "../src/remote-store.ts";
import {
  remoteSessionFile,
  remoteToken,
  sessionFile,
} from "../src/session-files.ts";
import { transportPeer, type WireRequest } from "./transport-peer.ts";

const lan = "http://192.168.1.20:4311";
const tailnet = "https://desk.example-tailnet.ts.net";
const token = `tok_${"a".repeat(64)}`;
const session = `ses_${"b".repeat(64)}`;
const main = join(import.meta.dirname, "../src/main.ts");

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function scratchHome() {
  const scratch = createScratchDirectory("cli-remote-");
  cleanups.push(scratch.remove);
  const directory = join(scratch.path, ".todo");
  return {
    home: scratch.path,
    directory,
    file: join(directory, "remotes.json"),
    /** Every file below the home with its text and time, to prove that a command wrote nothing. */
    files: () =>
      readdirSync(scratch.path, { recursive: true, encoding: "utf8" })
        .sort()
        .map((name) => {
          const path = join(scratch.path, name);
          const { mtimeMs, mode } = statSync(path);
          return [
            name,
            mode,
            mtimeMs,
            statSync(path).isFile() ? readFileSync(path, "utf8") : null,
          ];
        }),
  };
}
type Home = ReturnType<typeof scratchHome>;

/** Runs one command in this process. Only commands that name a remote host belong here: a bare one would look for 4310. */
async function todo({ home }: Home, ...argv: readonly string[]) {
  const written = { stdout: "", stderr: "" };
  const original = {
    stdout: process.stdout.write,
    stderr: process.stderr.write,
  };
  const database = process.env.TODO_DB;
  delete process.env.TODO_DB;
  const capture =
    (stream: "stdout" | "stderr") =>
    (chunk: string | Uint8Array, ...rest: unknown[]) => {
      written[stream] += Buffer.from(chunk as Uint8Array).toString("utf8");
      const done = rest.find((part) => typeof part === "function");
      (done as (() => void) | undefined)?.();
      return true;
    };
  process.stdout.write = capture("stdout") as typeof process.stdout.write;
  process.stderr.write = capture("stderr") as typeof process.stderr.write;
  try {
    const exitCode = await runCli([...argv], "test", { home });
    return { exitCode, ...written };
  } finally {
    process.stdout.write = original.stdout;
    process.stderr.write = original.stderr;
    if (database !== undefined) process.env.TODO_DB = database;
  }
}

async function todoJson(home: Home, ...argv: readonly string[]) {
  const { stdout, ...rest } = await todo(home, ...argv, "--format", "json");
  return { ...rest, stdout, json: JSON.parse(stdout) };
}

/** The same command as a process of its own, which is the way to give it a stdin. */
function todoWithInput(home: Home, input: string, ...argv: readonly string[]) {
  const child = spawn(process.execPath, ["--no-install", main, ...argv], {
    env: {
      PATH: process.env.PATH,
      HOME: home.home,
      USERPROFILE: home.home,
      TMPDIR: home.home,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const written = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk) => {
    written.stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    written.stderr += chunk;
  });
  child.stdin.end(input);
  return new Promise<{
    exitCode: number | null;
    stdout: string;
    stderr: string;
  }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (exitCode) => resolve({ exitCode, ...written }));
  });
}

const profile = {
  id: "work",
  name: "Work",
  created_at: "2030-01-01T00:00:00Z",
  updated_at: "2030-01-01T00:00:00Z",
  open_task_count: 1,
  inbox_task_count: 0,
};

const credential = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "session",
  name: null,
  profile: null,
  scope: "read-write",
  created_at: "2030-01-01T00:00:00Z",
  expires_at: "2030-02-01T00:00:00Z",
  revoked_at: null,
};

/** A Todo server as far as these commands ask it. */
async function host(
  answer: (request: WireRequest) => object | undefined = () => undefined,
) {
  const peer = await transportPeer((request) => {
    const other = answer(request);
    if (other) return other;
    if (request.path === "/health")
      return {
        service: "todo-server",
        contract: "0",
        build: "a".repeat(40),
        contract_major: 1,
      };
    if (request.path === "/auth/session") return credential;
    if (request.path === "/profiles") return [profile];
    return "close" as never;
  });
  cleanups.push(peer.close);
  return {
    ...peer,
    calls: () =>
      peer.requests
        .filter(({ path }) => path !== "/health")
        .map(
          ({ method, path, authorization }) =>
            `${method} ${path} ${authorization ?? "-"}`,
        ),
  };
}

/** An address on this computer where nothing listens. */
async function closedRoute() {
  const peer = await transportPeer(() => "close");
  await peer.close();
  return peer.origin;
}

describe("todo remote", () => {
  it("stores hosts and their routes in one private file", async () => {
    const home = scratchHome();
    const added = await todoJson(home, "remote", "add", "desk", lan, tailnet);
    expect(added.exitCode).toBe(0);
    expect(added.json).toEqual({
      generated_at: expect.any(String),
      remote: {
        name: "desk",
        selected: false,
        credential_stored: false,
        routes: [
          { position: 1, url: lan, kind: "lan", label: "Direct LAN" },
          {
            position: 2,
            url: tailnet,
            kind: "tailnet",
            label: "Tailscale Serve",
          },
        ],
      },
    });
    expect(added.stderr).toContain("Direct LAN");
    expect(added.stderr).toContain("not encrypted");
    expect(isPrivate(home.file)).toBe(true);
    expect(isPrivate(home.directory)).toBe(true);
    expect(JSON.parse(readFileSync(home.file, "utf8"))).toEqual({
      version: 1,
      selected: null,
      remotes: [
        {
          name: "desk",
          routes: [lan, tailnet],
          last_route: null,
          confirmed_build: null,
        },
      ],
    });
    expect(
      readdirSync(home.directory).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);

    const linked = await todoJson(home, "remote", "link", "den", tailnet);
    expect(linked).toMatchObject({ exitCode: 0, stderr: "" });
    const listed = await todoJson(home, "remote", "list");
    expect(
      listed.json.remotes.map(({ name }: { name: string }) => name),
    ).toEqual(["desk", "den"]);
    const text = await todo(home, "remote", "list");
    expect(text.stdout).toContain(`1. Direct LAN ${lan}`);
    expect(text.stdout).toContain("todo login --remote desk");

    expect((await todo(home, "remote", "unlink", "DESK")).exitCode).toBe(0);
    expect((await todoJson(home, "remote", "list")).json.remotes).toHaveLength(
      1,
    );
  });

  it("changes the routes of a host by address or position", async () => {
    const home = scratchHome();
    const urls = async (...argv: readonly string[]) => {
      const { exitCode, json } = await todoJson(home, "remote", ...argv);
      expect(exitCode, argv.join(" ")).toBe(0);
      return json.remote.routes.map(({ url }: { url: string }) => url);
    };
    expect(await urls("add", "desk", tailnet)).toEqual([tailnet]);
    expect(await urls("route", "add", "desk", lan, "--position", "1")).toEqual([
      lan,
      tailnet,
    ]);
    expect(await urls("route", "reorder", "desk", "2", lan)).toEqual([
      tailnet,
      lan,
    ]);
    expect(await urls("route", "remove", "desk", "1")).toEqual([lan]);
    const last = await todoJson(home, "remote", "route", "remove", "desk", "1");
    expect(last).toMatchObject({
      exitCode: 2,
      json: { code: "invalid_args", message: expect.stringContaining("only") },
    });
  });

  it("refuses a bad name or address without repeating or storing it", async () => {
    const home = scratchHome();
    for (const [name, address] of [
      ["desk", "http://owner:hunter2@192.168.1.20:4311"],
      ["desk", "https://desk.example.com/?token=hunter2"],
      ["desk", "http://hunter2.example.com:4311"],
      ["desk", "http://127.0.0.1:4310"],
      ["local", lan],
      ["../hunter2", lan],
    ] as const) {
      const refused = await todoJson(home, "remote", "add", name, address);
      expect(refused.exitCode, address).toBe(2);
      expect(refused.json.code).toBe("invalid_args");
      expect(refused.stdout + refused.stderr).not.toContain("hunter2");
    }
    expect(existsSync(home.file)).toBe(false);
  });

  it("writes nothing for a command that only reads", async () => {
    const empty = scratchHome();
    for (const argv of [
      ["remote"],
      ["remote", "--help"],
      ["remote", "add", "--help"],
      ["remote", "route", "--help"],
      ["remote", "list"],
      ["remote", "status"],
      ["remote", "status", "desk"],
    ])
      await todo(empty, ...argv);
    expect(empty.files()).toEqual([]);

    const home = scratchHome();
    const server = await host();
    await todo(home, "remote", "add", "desk", server.origin);
    remoteToken(remoteDatabase(home.directory, "desk")).save(token);
    const before = home.files();
    expect((await todo(home, "remote", "status")).exitCode).toBe(0);
    expect((await todo(home, "remote", "list")).exitCode).toBe(0);
    const profiles = await todo(home, "profile", "list", "--remote", "desk");
    expect(profiles).toMatchObject({ exitCode: 0, stderr: "" });
    expect(home.files()).toEqual(before);
  });

  it("does not guess when the stored list is damaged", async () => {
    const home = scratchHome();
    mkdirSync(home.directory, { mode: 0o700 });
    for (const text of [
      "{",
      '{"version":2,"selected":null,"remotes":[]}',
      `{"version":1,"selected":"gone","remotes":[]}`,
    ]) {
      writeFileSync(home.file, text, { mode: 0o600 });
      for (const argv of [
        ["remote", "list"],
        ["remote", "add", "desk", lan],
        ["list"],
      ]) {
        const refused = await todoJson(home, ...argv);
        expect(refused.exitCode, `${argv} ${text}`).toBe(1);
        expect(refused.json.message).toContain("damaged");
      }
      expect(readFileSync(home.file, "utf8")).toBe(text);
    }
  });
});

describe("a command for a remote host", () => {
  it("goes there with the credential of that host, by flag or by default", async () => {
    const home = scratchHome();
    const server = await host();
    await todo(home, "remote", "add", "desk", server.origin);
    remoteToken(remoteDatabase(home.directory, "desk")).save(token);

    const named = await todoJson(home, "profile", "list", "--remote", "desk");
    expect(named).toMatchObject({ exitCode: 0 });
    expect(named.stdout).toContain('"Work"');
    expect(server.calls()).toEqual([
      expect.stringMatching(
        new RegExp(`^GET /profiles\\S* Bearer ${token}$`, "u"),
      ),
    ]);

    expect((await todo(home, "remote", "use", "desk")).exitCode).toBe(0);
    const chosen = await todoJson(home, "profile", "list");
    expect(chosen.json.profiles).toEqual(named.json.profiles);
    expect(server.calls()).toHaveLength(2);
    for (const argv of [["--clear"], ["local"]]) {
      await todo(home, "remote", "use", "desk");
      const cleared = await todoJson(home, "remote", "use", ...argv);
      expect(cleared.json.selected).toBeNull();
    }
  });

  it("refuses flags that name another server, and commands that work only on the host", async () => {
    const home = scratchHome();
    const server = await host();
    await todo(home, "remote", "add", "desk", server.origin);
    for (const [message, ...argv] of [
      ["--db", "list", "--remote", "desk", "--db", join(home.home, "other.db")],
      ["todo server", "server", "status", "--remote", "desk"],
      ["reset-passphrase", "reset-passphrase", "--remote", "desk"],
      ["profile create", "profile", "create", "Den", "--remote", "desk"],
      ["profiler", "profiler", "runs", "--remote", "desk"],
      ["profiler", "diagnostics", "runs", "--remote", "desk"],
      ["--remote", "list", "--remote", ""],
      ["No remote host has that name", "list", "--remote", "den"],
    ] as const) {
      const refused = await todoJson(home, ...argv);
      expect(refused.exitCode, argv.join(" ")).toBe(2);
      expect(refused.json.code).toBe("invalid_args");
      expect(refused.json.message).toContain(message);
    }
    expect(server.requests).toEqual([]);
  });

  it("names the host in the way back to a credential", async () => {
    const home = scratchHome();
    const server = await host();
    await todo(home, "remote", "add", "desk", server.origin);
    const missing = await todoJson(home, "list", "--remote", "desk");
    expect(missing).toMatchObject({
      exitCode: 3,
      json: { code: "auth_required" },
    });
    expect(missing.json.message).toContain("--remote desk");
    expect(missing.json.message).toContain("todo remote token desk");
    expect(server.calls()).toEqual([]);
  });

  it("reports each route, the route in use and the credential", async () => {
    const home = scratchHome();
    const server = await host();
    const closed = await closedRoute();
    await todo(home, "remote", "add", "desk", closed, server.origin);
    const signedOut = await todoJson(home, "remote", "status", "desk");
    expect(signedOut).toMatchObject({
      exitCode: 0,
      json: {
        name: "desk",
        active: server.origin,
        auth: "none",
        routes: [
          { url: closed, state: "failed", code: "unreachable", active: false },
          { url: server.origin, state: "reachable", active: true },
        ],
      },
    });
    expect(signedOut.json.routes[1].latency_ms).toBeGreaterThanOrEqual(0);

    remoteToken(remoteDatabase(home.directory, "desk")).save(token);
    const accepted = await todoJson(home, "remote", "status");
    expect(accepted).toMatchObject({ exitCode: 0, json: { auth: "accepted" } });
    expect(accepted.stdout + accepted.stderr).not.toContain(token);

    await server.close();
    cleanups.splice(cleanups.indexOf(server.close), 1);
    const gone = await todoJson(home, "remote", "status");
    expect(gone).toMatchObject({
      exitCode: 1,
      json: { active: null, auth: "unknown" },
    });
    const list = await todoJson(home, "profile", "list", "--remote", "desk");
    expect(list).toMatchObject({ exitCode: 1 });
    expect(list.json.code).toBe("server_required");
    expect(list.stdout + list.stderr).not.toContain(token);
  });

  it("signs in only for a Profile the host has", async () => {
    const home = scratchHome();
    const server = await host(({ method, path }) =>
      path === "/auth/sessions" && method === "POST"
        ? { ...credential, credential: session }
        : undefined,
    );
    await todo(home, "remote", "add", "desk", server.origin);
    const login = (name: string) =>
      todoWithInput(
        home,
        "correct horse battery\n",
        ...["login", "--password-stdin", "--profile", name],
        ...["--remote", "desk", "--format", "json"],
      );
    const unknown = await login("den");
    expect(unknown.exitCode).toBe(3);
    expect(JSON.parse(unknown.stdout).message).toContain("--profile: Work");
    const database = remoteDatabase(home.directory, "desk");
    expect(existsSync(`${database}.credentials`)).toBe(false);

    const known = await login("Work");
    expect(known).toMatchObject({ exitCode: 0 });
    for (const { stdout, stderr } of [unknown, known])
      expect(stdout + stderr).not.toMatch(/correct horse|ses_/u);
    const own = sessionFile(database, { profile: "Work" });
    expect(own.read()).toBe(session);
    expect(isPrivate(`${database}.credentials`)).toBe(true);
    // The credentials of this computer are in another folder and stay as they were.
    expect(existsSync(join(home.directory, "todo.db.credentials"))).toBe(false);
  }, 20_000);
});

describe("the credentials of a remote host", () => {
  it("takes an Access Token only from stdin and forgets it with the host", async () => {
    const home = scratchHome();
    const added = await todoWithInput(
      home,
      `${token}\n`,
      ...["remote", "add", "desk", tailnet, "--token-stdin", "--use"],
      ...["--format", "json"],
    );
    expect(added.exitCode).toBe(0);
    expect(JSON.parse(added.stdout).remote).toMatchObject({
      selected: true,
      credential_stored: true,
    });
    const database = remoteDatabase(home.directory, "desk");
    expect(remoteToken(database).read()).toBe(token);
    expect(readFileSync(home.file, "utf8")).not.toContain("tok_");

    const wrong = await todoWithInput(
      home,
      "hunter2-not-a-token\n",
      ...["remote", "token", "desk", "--format", "json"],
    );
    expect(wrong.exitCode).toBe(2);
    expect(
      added.stdout + added.stderr + wrong.stdout + wrong.stderr,
    ).not.toMatch(/hunter2|tok_[0-9a-f]/u);
    expect(remoteToken(database).read()).toBe(token);

    expect((await todo(home, "remote", "remove", "desk")).exitCode).toBe(0);
    expect(existsSync(`${database}.credentials`)).toBe(false);
    expect((await todoJson(home, "remote", "list")).json).toMatchObject({
      selected: null,
      remotes: [],
    });
  }, 20_000);

  it("prefers the credential of a Profile over the token of the host", () => {
    const home = scratchHome();
    const database = remoteDatabase(home.directory, "desk");
    const work = { profile: "work", remote: "desk" };
    remoteToken(database).save(token);
    expect(remoteSessionFile(database, work).read()).toBe(token);
    remoteSessionFile(database, work).save(session);
    expect(remoteSessionFile(database, work).read()).toBe(session);
    expect(
      remoteSessionFile(database, { ...work, profile: "home" }).read(),
    ).toBe(token);
    // Naming a credential Profile asks for that one and nothing else.
    expect(() =>
      remoteSessionFile(database, {
        ...work,
        credentialProfile: "home",
      }).read(),
    ).toThrow("home");
    remoteSessionFile(database, work).remove(session);
    expect(remoteSessionFile(database, work).read()).toBe(token);
  });

  it("forgets a token on logout without asking the host to revoke it", async () => {
    const home = scratchHome();
    const server = await host();
    await todo(home, "remote", "add", "desk", server.origin);
    const stored = remoteToken(remoteDatabase(home.directory, "desk"));
    stored.save(token);
    expect((await todo(home, "logout", "--remote", "desk")).exitCode).toBe(0);
    expect(stored.exists()).toBe(false);
    expect(server.calls()).toEqual([]);
  });
});
