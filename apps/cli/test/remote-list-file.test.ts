// The file with the remote hosts and the folder of their credentials: what cannot be read, what changes together, and
// what happens when the entry changes while a command still runs.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  addRemoteHost,
  emptyRemoteHosts,
  findRemoteHost,
  replaceRemoteHost,
} from "@todo/client-core";
import {
  canLinkFiles,
  linkFolder,
  refuseRemoval,
} from "../../../scripts/test-files.ts";
import {
  changeRemotes,
  readRemotes,
  remoteDatabase,
  saveRemoteCredential,
} from "../src/remote-store.ts";
import { sessionFile } from "../src/session-files.ts";
import {
  cleanups,
  credential,
  host,
  lan,
  scratchHome,
  session,
  tailnet,
  todo,
  todoJson,
  todoWithInput,
} from "./remote-home.ts";

const recovery = (file: string) => [
  file,
  "todo remote add",
  "todo remote use <name>",
  "--remote local still works",
];

describe("a list that cannot be read", () => {
  it("names the file and the way back, for every reason", async () => {
    const home = scratchHome();
    mkdirSync(home.file, { recursive: true, mode: 0o700 });
    expect(() => readRemotes(home.directory)).toThrow("cannot be read");
    const refused = await todoJson(home, "remote", "list");
    expect(refused).toMatchObject({
      exitCode: 1,
      json: { code: "runtime_error" },
    });
    for (const part of recovery(home.file))
      expect(refused.json.message).toContain(part);
  });

  it("is damaged text, and says so with the same way back", async () => {
    const home = scratchHome();
    mkdirSync(home.directory, { mode: 0o700 });
    writeFileSync(home.file, "{", { mode: 0o600 });
    const refused = await todoJson(home, "list");
    for (const part of ["is damaged", ...recovery(home.file)])
      expect(refused.json.message).toContain(part);
  });

  it.skipIf(!canLinkFiles)(
    "is a link that leads nowhere, never an empty list",
    async () => {
      const home = scratchHome();
      mkdirSync(home.directory, { mode: 0o700 });
      symlinkSync(join(home.home, "gone.json"), home.file);
      for (const argv of [["list"], ["remote", "add", "desk", lan]]) {
        const refused = await todoJson(home, ...argv);
        expect(refused.exitCode, argv.join(" ")).toBe(1);
        for (const part of recovery(home.file))
          expect(refused.json.message).toContain(part);
      }
      expect(existsSync(join(home.home, "gone.json"))).toBe(false);
    },
  );
});

describe("the folder of the list", () => {
  it("may be a link to another folder", async () => {
    const home = scratchHome();
    const real = join(home.home, "synced", "todo");
    mkdirSync(real, { recursive: true, mode: 0o700 });
    linkFolder(real, home.directory);
    const added = await todo(home, "remote", "add", "desk", tailnet);
    expect(added).toMatchObject({ exitCode: 0 });
    expect(readFileSync(join(real, "remotes.json"), "utf8")).toContain(tailnet);
  });

  it("is named with the reason when nothing can be written there", async () => {
    const home = scratchHome();
    await todo(home, "remote", "add", "desk", tailnet);
    cleanups.push(refuseRemoval(home.directory));
    const refused = await todoJson(home, "remote", "use", "desk");
    expect(refused.exitCode).toBe(1);
    expect(refused.json.message).toMatch(
      /^The Todo command failed at .*\.todo.*: .+\.$/u,
    );
  });
});

describe("a host and its credentials", () => {
  it("change under one lock, or not at all", () => {
    const { directory } = scratchHome();
    const seen: boolean[] = [];
    changeRemotes(
      directory,
      (hosts) => addRemoteHost(hosts, "desk", [tailnet]),
      () => {
        // The lock is still held, and the list is stored already.
        seen.push(existsSync(`${directory}/remotes.json`));
        expect(() => changeRemotes(directory, (hosts) => hosts)).toThrow(
          "busy",
        );
      },
    );
    expect(seen).toEqual([true]);
    expect(() =>
      changeRemotes(
        directory,
        () => {
          throw new Error("refused");
        },
        () => seen.push(false),
      ),
    ).toThrow("refused");
    expect(seen).toEqual([true]);
  }, 30_000);

  it("does not store a credential for an entry that another command replaced", () => {
    const { directory } = scratchHome();
    const start = changeRemotes(directory, (hosts) =>
      addRemoteHost(hosts, "desk", [tailnet]),
    ).remotes[0];
    if (!start) throw new Error("desk is missing");
    const saved: string[] = [];
    saveRemoteCredential(directory, start, () => saved.push("first"));
    changeRemotes(directory, () =>
      addRemoteHost(emptyRemoteHosts, "desk", [lan]),
    );
    const late = () =>
      saveRemoteCredential(directory, start, () => saved.push("late"));
    expect(late).toThrow("its credential was not stored");
    changeRemotes(directory, () => emptyRemoteHosts);
    expect(late).toThrow("desk was removed or got other routes");
    expect(saved).toEqual(["first"]);
  });

  it("does not store a credential for another host behind the same routes", () => {
    const known = "0b0f4b7e-3c1d-4e5f-8a6b-7c8d9e0f1a2b";
    const other = "9d2c1a55-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
    const { directory } = scratchHome();
    const become = (confirmed_host_id: string) =>
      changeRemotes(directory, (hosts) =>
        replaceRemoteHost(hosts, {
          ...findRemoteHost(hosts, "desk"),
          confirmed_host_id,
        }),
      );
    changeRemotes(directory, (hosts) =>
      addRemoteHost(hosts, "desk", [lan, tailnet]),
    );
    const desk = () => findRemoteHost(readRemotes(directory), "desk");
    const saved: string[] = [];
    const unconfirmed = desk();
    become(known);
    // Nobody had said who the host is, so nothing contradicts what another command learned meanwhile.
    saveRemoteCredential(directory, unconfirmed, () => saved.push("first"));
    const confirmed = desk();
    saveRemoteCredential(directory, confirmed, () => saved.push("second"));
    become(other);
    expect(() =>
      saveRemoteCredential(directory, confirmed, () => saved.push("late")),
    ).toThrow(
      "desk was removed or got other routes or another host id while this command was running, so its credential was not stored.",
    );
    expect(saved).toEqual(["first", "second"]);
  });

  it("keeps a sign-in out of a host that was replaced while the command ran", async () => {
    const home = scratchHome();
    const server = await host(({ method, path }) => {
      if (method !== "POST" || path !== "/auth/sessions") return undefined;
      changeRemotes(home.directory, () =>
        addRemoteHost(emptyRemoteHosts, "desk", [lan]),
      );
      return { ...credential, credential: session };
    });
    await todo(home, "remote", "add", "desk", server.origin);
    const refused = await todoWithInput(
      home,
      "correct horse battery\n",
      ...["login", "--password-stdin", "--profile", "work"],
      ...["--remote", "desk"],
    );
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain("its credential was not stored");
    const database = remoteDatabase(home.directory, "desk");
    expect(existsSync(`${database}.credentials`)).toBe(false);
    expect(server.calls().at(-1)).toBe(
      `DELETE /auth/session Bearer ${session}`,
    );
  }, 30_000);
});

describe("the hints of remote status", () => {
  it("name the Profile that has no credential", async () => {
    const home = scratchHome();
    const server = await host();
    await todo(home, "remote", "add", "desk", server.origin);
    const text = await todo(
      home,
      ...["remote", "status", "desk", "--profile", "work"],
    );
    expect(text.stdout).toContain(
      "credential: none is stored for Profile work; run todo login --profile work --remote desk or todo remote token desk",
    );
    const own = sessionFile(remoteDatabase(home.directory, "desk"), {
      profile: "work",
    });
    own.save(session);
    const known = await todo(
      home,
      ...["remote", "status", "desk", "--profile", "work"],
    );
    expect(known.stdout).not.toContain("none is stored");
  });
});
