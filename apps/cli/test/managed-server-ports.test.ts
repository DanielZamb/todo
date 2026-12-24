import { readFile, realpath, stat, symlink, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { userInfo } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { type ConformanceHost, conformanceCases } from "@todo/client-core";
import { withScratch } from "../../../harness/src/scratch.ts";
import {
  nodeFiles,
  nodeManagedServerPorts,
  nodeProbe,
  nodeRun,
  resolveAccountHome,
} from "../src/managed-server-ports.ts";

// The CLI's real ports for the managed-server module (P2 36eba94c), run against a scratch folder the test makes under the user temp
// folder and removes itself. It reaches no harness runner and no port but a loopback listener of its own on port 0; the program it
// runs is a few lines that echo their arguments and environment, never `launchctl` and never `todo-server`.
const echo = `
const args = process.argv.slice(2);
const at = (name) => args.indexOf(name);
if (at("--sleep") >= 0) {
  setTimeout(() => {}, Number(args[at("--sleep") + 1]));
} else {
  process.stdout.write(JSON.stringify({ argv: args, env: process.env }));
  process.stderr.write("note on stderr");
  process.exitCode = at("--exit") >= 0 ? Number(args[at("--exit") + 1]) : 0;
}
`;

let host: ConformanceHost | undefined;
let home = "";
let finish: () => void = () => undefined;
let scratching: Promise<void> | undefined;

beforeAll(async () => {
  if (process.platform === "win32") return;
  let ready: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  scratching = withScratch("ports-cli", async (root, environment) => {
    const work = `${root}/work`;
    await nodeFiles.mkdir(work, 0o700);
    await writeFile(`${root}/echo.mjs`, echo);
    home = environment.HOME;
    host = {
      scratch: work,
      files: nodeFiles,
      run: nodeRun,
      probe: nodeProbe,
      unique: nodeManagedServerPorts({ home, bundled: `${root}/bundled` })
        .unique,
      write: (path, text, mode) => writeFile(path, text, { mode }),
      read: (path) => readFile(path, "utf8"),
      modeOf: async (path) => (await stat(path)).mode & 0o777,
      symlink: (target, path) => symlink(target, path),
      listen: async () => {
        const server = createServer();
        await new Promise<void>((resolve) =>
          server.listen(0, "127.0.0.1", resolve),
        );
        return {
          port: (server.address() as AddressInfo).port,
          close: () =>
            new Promise<void>((resolve) => server.close(() => resolve())),
        };
      },
      echo: { executable: process.execPath, args: [`${root}/echo.mjs`] },
    };
    ready();
    await finished;
  });
  await started;
});

afterAll(async () => {
  finish();
  await scratching;
});

const check = {
  equal: (actual: unknown, expected: unknown, message: string) =>
    expect(actual, message).toEqual(expected),
  ok: (value: unknown, message: string) => expect(value, message).toBeTruthy(),
};

// The managed server is a macOS LaunchAgent; on Windows every verb refuses before it reaches a port.
describe.skipIf(process.platform === "win32")(
  "the CLI's managed-server ports",
  () => {
    it("run in a scratch folder under the user temp folder, and the service's HOME is not the account's home", async () => {
      const real = await realpath(userInfo().homedir);
      expect(await realpath(home)).not.toBe(real);
      expect((await realpath(host?.scratch ?? "")).startsWith(real)).toBe(
        false,
      );
    });

    for (const { name, run } of conformanceCases(() => {
      if (host === undefined)
        throw new Error("The scratch folder is not ready.");
      return host;
    }, check))
      it(name, run);

    it("gives the service a PATH that holds /bin, where launchctl lives", () => {
      const ports = nodeManagedServerPorts({
        home,
        bundled: "/scratch/bundled",
      });
      expect(ports.servicePath.split(":")).toContain("/bin");
      expect(
        nodeManagedServerPorts({
          home,
          bundled: "/scratch/bundled",
          environment: { PATH: "/custom/bin" },
        }).servicePath,
      ).toBe("/custom/bin:/bin");
      expect(
        nodeManagedServerPorts({
          home,
          bundled: "/scratch/bundled",
          environment: { PATH: "" },
        }).servicePath,
      ).toBe("/bin");
    });

    it("reads the account's home from the system, whatever $HOME says", () => {
      const ports = nodeManagedServerPorts({
        home,
        bundled: "/scratch/bundled",
        environment: { HOME: "/scratch/elsewhere" },
      });
      expect(ports.realHome()).toBe(resolveAccountHome());
      expect(ports.home).toBe(home);
    });

    it("keeps realHome distinct from scratch HOME even when process.env.HOME is overridden under Bun", () => {
      const previous = process.env.HOME;
      try {
        process.env.HOME = home;
        const ports = nodeManagedServerPorts({
          home,
          bundled: "/scratch/bundled",
        });
        expect(resolveAccountHome()).not.toBe(home);
        expect(ports.realHome()).not.toBe(home);
      } finally {
        if (previous === undefined) delete process.env.HOME;
        else process.env.HOME = previous;
      }
    });

    it("offers the environment it was given without the variables that are not set", () => {
      const ports = nodeManagedServerPorts({
        home,
        bundled: "/scratch/bundled",
        environment: { A: "1", B: undefined, TODO_X: "2" },
      });
      expect(ports.environment()).toEqual({ A: "1", TODO_X: "2" });
    });
  },
);
