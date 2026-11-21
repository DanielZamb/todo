import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { withCleanup } from "../src/cleanup-error.mjs";
import { launchIdentity, ownsGroup } from "../src/cli/owned-groups.ts";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { loopbackPort } from "../src/listener.ts";
import {
  runGroup,
  startGroup,
  stopGroup,
  untilAborted,
} from "../src/process-group.ts";
import { digest, readRewriteBuild } from "../src/rewrite/build.ts";
import { readRewriteHealth } from "../src/rewrite/health.ts";
import { stageLauncher } from "../src/rewrite/launcher.ts";
import {
  requireEmptyGroup,
  requireReleasedListener,
} from "../src/rewrite/process-evidence.ts";
import { protectScratch, withScratch } from "../src/scratch.ts";

const source = "1".repeat(40);
const contract = "a".repeat(64);
const body = {
  service: "todo-server",
  build: source,
  contract_major: 1,
  contract,
};
const health = (payload: object, status = 200, header = "1") =>
  Response.json(payload, {
    status,
    headers: { "x-todo-contract-major": header },
  });
const buildIdentity = { source, major: 1, contract } as const;

it("checks the status before trusting a matching health body", async () => {
  await expect(readRewriteHealth(health(body), buildIdentity)).resolves.toEqual(
    body,
  );
  await expect(
    readRewriteHealth(health(body, 503), buildIdentity),
  ).rejects.toThrow("HTTP 503");
});

it("requires the literal health contract major header", async () => {
  await expect(
    readRewriteHealth(health(body, 200, "2"), buildIdentity),
  ).rejects.toThrow("major header mismatch");
});

for (const [field, value] of [
  ["service", "unrelated-server"],
  ["build", "2".repeat(40)],
  ["contract_major", 2],
  ["contract", "b".repeat(64)],
] as const)
  it(`rejects wrong health ${field} with otherwise matching evidence`, async () => {
    await expect(
      readRewriteHealth(health({ ...body, [field]: value }), buildIdentity),
    ).rejects.toThrow();
  });

it("rejects a hashed build receipt with a substituted executable", async () => {
  await withScratch("m48-receipt", async (root) => {
    const cli = join(root, "todo");
    const server = join(root, "todo-server");
    const engine = join(root, "libtodo-sqlite3.dylib");
    for (const path of [cli, server, engine]) writeFileSync(path, path);
    const receipt = join(root, "build.json");
    writeFileSync(
      receipt,
      JSON.stringify({
        ...buildIdentity,
        sha256: {
          cli: digest(cli),
          server: digest(server),
          engine: digest(engine),
        },
      }),
    );
    expect(readRewriteBuild(root, receipt).source).toBe(source);
    writeFileSync(cli, "changed");
    expect(() => readRewriteBuild(root, receipt)).toThrow("SHA-256 mismatch");
  });
});

for (const tamper of ["server", "engine"] as const)
  it(`does not exec when the staged sibling detects post-stage ${tamper} tampering`, async () => {
    await withScratch("m48-launcher", async (root, env, cleanup) => {
      const dir = join(root, "stock");
      await Bun.write(join(dir, "todo"), "#!/bin/sh\nexit 0\n");
      const cli = join(dir, "todo");
      const server = join(dir, "todo-server");
      const engine = join(dir, "libtodo-sqlite3.dylib");
      writeFileSync(server, "#!/bin/sh\nprintf 'fixture-executed\\n'\n", {
        mode: 0o700,
      });
      writeFileSync(engine, "engine");
      const receipt = join(root, "build.json");
      writeFileSync(
        receipt,
        JSON.stringify({
          ...buildIdentity,
          sha256: {
            cli: digest(cli),
            server: digest(server),
            engine: digest(engine),
          },
        }),
      );
      const build = readRewriteBuild(dir, receipt);
      const profile = await proveIsolation(root, env);
      const database = join(root, "t.db");
      const staged = stageLauncher({
        build,
        root,
        database,
        home: env.HOME,
        config: JSON.stringify({ command: "/usr/bin/true", args: [] }),
      });
      const ownership = launchIdentity(cleanup, 0);
      ownership.close();
      writeFileSync(staged.release, "");
      writeFileSync(build[tamper], `${readFileSync(build[tamper], "utf8")}\n`);
      const result = await runGroup(
        [sandboxExec, "-f", profile, join(root, "todo-server")],
        {
          cwd: root,
          env: { ...env, TODO_DB: database, TODO_PORT: "0" },
          timeoutMs: 4000,
        },
      );
      expect(result.exitCode).toBe(1);
      expect(existsSync(staged.log)).toBe(false);
    });
  }, 20_000);

it("detects a live owned fixture group and listener when teardown omits it", async () => {
  let scratchRoot = "";
  await withScratch("m48-leak", async (root, env, cleanup) => {
    scratchRoot = root;
    const profile = await proveIsolation(root, env);
    const node = Bun.which("node");
    if (!node) throw new Error("Missing Node runtime");
    const launch = launchIdentity(cleanup, 0);
    const child = startGroup(
      [
        sandboxExec,
        "-f",
        profile,
        node,
        "-e",
        `
        const server = require("node:net").createServer();
        server.listen({ host: "127.0.0.1", port: 0 }, () =>
          console.log(server.address().port)
        );
        setTimeout(() => process.exit(0), 6000);
      `,
      ],
      { cwd: root, env, launchFd: launch.fd },
    );
    launch.close();
    const pgid = child.pgid;
    if (pgid === undefined) throw new Error("Leak fixture did not launch");
    let listener: number | undefined;
    await withCleanup(
      async () => {
        const deadline = AbortSignal.timeout(3000);
        while (!child.stdout.endsWith("\n")) {
          await Bun.sleep(20);
          deadline.throwIfAborted();
        }
        listener = Number(child.stdout);
        expect(loopbackPort(pgid)).toBe(listener);
        expect(await ownsGroup(launch, pgid)).toBe(true);
        expect(() => requireEmptyGroup(pgid)).toThrow(
          `Owned group ${pgid} still has 1 members`,
        );
        console.log(
          JSON.stringify({ kind: "live-owned-group-negative", pgid, listener }),
        );
        const ownedPort = listener;
        expect(() => requireReleasedListener(ownedPort)).toThrow(
          `Could not confirm listener ${ownedPort} was released`,
        );
      },
      () =>
        protectScratch(root, async () => {
          await stopGroup(pgid, undefined, (pgid) => ownsGroup(launch, pgid));
          await untilAborted(AbortSignal.timeout(2000), () => child.exited);
          expect(requireEmptyGroup(pgid)).toEqual({
            pgid,
            remaining: 0,
            unreaped: 0,
          });
          if (listener !== undefined) requireReleasedListener(listener);
          console.log(
            JSON.stringify({ kind: "live-fixture-drained", pgid, listener }),
          );
        }),
    );
  });
  expect(existsSync(scratchRoot)).toBe(false);
}, 20_000);
