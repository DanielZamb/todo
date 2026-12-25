// Rules of the remote commands that no other test would miss if they broke.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Option } from "effect";
import { remoteName } from "../src/command-context.ts";
import { remoteServer } from "../src/remote-server.ts";
import { remoteDatabase } from "../src/remote-store.ts";
import { remoteToken, sessionFile } from "../src/session-files.ts";
import {
  cleanups,
  closedRoute,
  credential,
  host,
  lan,
  scratchHome,
  session,
  tailnet,
  todo,
  todoProcess,
  todoWithInput,
  token,
} from "./remote-home.ts";
import { PeerRefusal } from "./transport-peer.ts";

const limit = 30_000;

it(
  "refuses init for a host before it looks for a route",
  async () => {
    const home = scratchHome();
    await todo(home, "remote", "add", "desk", await closedRoute());
    const init = await todoWithInput(
      home,
      "correct horse battery\n",
      ...["init", "--password-stdin", "--remote", "desk"],
    );
    expect(init.exitCode).toBe(2);
    expect(init.stderr).toContain("todo init works only on the host itself");
  },
  limit,
);

it("gives a new host nothing that an earlier host of its name left", async () => {
  const home = scratchHome();
  const left = remoteToken(remoteDatabase(home.directory, "desk"));
  left.save(token);
  await todo(home, "remote", "add", "desk", tailnet);
  expect(left.exists()).toBe(false);
});

it(
  "says at login that every route is plain HTTP",
  async () => {
    const home = scratchHome();
    const server = await host(({ method, path }) =>
      path === "/auth/sessions" && method === "POST"
        ? { ...credential, credential: session }
        : undefined,
    );
    await todo(home, "remote", "add", "desk", lan);
    await todo(home, "remote", "add", "den", server.origin);
    const login = (name: string) =>
      todoWithInput(
        home,
        "correct horse battery\n",
        ...["login", "--password-stdin", "--profile", "work"],
        ...["--remote", name],
      );
    expect((await login("desk")).stderr).toContain("only plain HTTP routes");
    // Nobody else can read what stays on this computer.
    const here = await login("den");
    expect(here.exitCode).toBe(0);
    expect(here.stderr).not.toContain("only plain HTTP routes");
  },
  limit,
);

it("refuses a LAN address whose build is not the confirmed one", async () => {
  const { directory, file } = scratchHome();
  mkdirSync(directory, { mode: 0o700 });
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      selected: null,
      remotes: [
        {
          name: "desk",
          routes: [lan, tailnet],
          last_route: lan,
          confirmed_build: "c".repeat(40),
        },
      ],
    }),
    { mode: 0o600 },
  );
  const asked: string[] = [];
  const server = remoteServer({
    directory,
    name: "desk",
    options: {},
    transport: async (request) => {
      asked.push(new URL(request.url).protocol);
      if (request.url.startsWith("https:"))
        throw Object.assign(new TypeError("no route"), {
          code: "ECONNREFUSED",
        });
      return Response.json(
        {
          service: "todo-server",
          contract: "0",
          build: "a".repeat(40),
          contract_major: 1,
        },
        { headers: { "X-Todo-Contract-Major": "1" } },
      );
    },
  });
  cleanups.push(() => server.close());
  await expect(server.connect()).rejects.toThrow("another build");
  expect(asked).toContain("http:");
});

it("never gives the credential of a host to the address of --server", async () => {
  const home = scratchHome();
  const desk = await host();
  const other = await host();
  await todo(home, "remote", "add", "desk", desk.origin);
  remoteToken(remoteDatabase(home.directory, "desk")).save(token);
  const read = await todo(
    home,
    ...["diagnostics", "--server", other.origin, "--remote", "desk"],
  );
  expect(read.exitCode).toBe(2);
  expect(other.requests).toEqual([]);
});

it(
  "lets TODO_DB win over the default host",
  async () => {
    const home = scratchHome();
    const desk = await host();
    await todo(home, "remote", "add", "desk", desk.origin, "--use");
    remoteToken(remoteDatabase(home.directory, "desk")).save(token);
    const env = { TODO_DB: join(home.home, "other.db") };
    await todoProcess(home, ["list"], { env }).done;
    expect(desk.requests).toEqual([]);
    // The same command without it goes to the host, so the line above is no accident.
    await todoProcess(home, ["profile", "list"]).done;
    expect(desk.calls()).toEqual([`GET /profiles Bearer ${token}`]);
  },
  limit,
);

it.each(["local", "LOCAL"])("reads --remote %s as no host", (name) => {
  expect(remoteName({ remote: Option.some(name) })).toBeUndefined();
  expect(remoteName({ remote: Option.some("desk") })).toBe("desk");
});

it("ends remote status with 3 when the host refuses the credential", async () => {
  const home = scratchHome();
  const server = await host(({ path }) =>
    path === "/auth/session"
      ? new PeerRefusal(401, {
          _tag: "Unauthorized",
          message: "invalid or expired session",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        })
      : undefined,
  );
  await todo(home, "remote", "add", "desk", server.origin);
  remoteToken(remoteDatabase(home.directory, "desk")).save(token);
  const status = await todo(home, "remote", "status", "desk");
  expect(status.stdout).toContain("credential: rejected");
  expect(status.exitCode).toBe(3);
});

it("ends an Owner Session on the host at logout", async () => {
  const home = scratchHome();
  const desk = await host();
  await todo(home, "remote", "add", "desk", desk.origin);
  const own = sessionFile(remoteDatabase(home.directory, "desk"), {
    profile: "work",
  });
  own.save(session);
  await todo(home, "logout", "--profile", "work", "--remote", "desk");
  expect(desk.calls()).toEqual([`DELETE /auth/session Bearer ${session}`]);
  expect(existsSync(home.file)).toBe(true);
});
