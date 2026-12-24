import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { sandboxExec } from "../src/isolation.ts";
import { runGroup } from "../src/process-group.ts";
import { withScratch } from "../src/scratch.ts";
import { hasSandbox } from "./support/platform.ts";
import { reservedPorts, trapEnvironment } from "./support/port-trap.ts";

// The port trap (P1 13717444), one attempt per binder kind. Each attempt runs in a child under a sandbox profile that denies binding
// 4310 and 14310, so a trap that failed to fire could not bind either: these tests need no lease. The profile is the part of the
// section 5 profile that matters here; its file-read denials name the real home folder, which the owner-folder rule keeps to its
// five sites, and the probe reads nothing of the owner's.
const harness = fileURLToPath(new URL("..", import.meta.url));
const probe = join(harness, "test/support/port-trap-probe.ts");
const vitest = join(harness, "node_modules/vitest/vitest.mjs");
const profile = `(version 1)
(allow default)
(deny network-bind network-inbound (local tcp "*:4310") (local udp "*:4310") (local tcp "*:14310") (local udp "*:14310"))
`;

async function sandboxed(
  command: (profile: string, root: string) => readonly [string, ...string[]],
  environment: Record<string, string> = {},
  cwd?: string,
) {
  return withScratch("port-trap", async (root, env) => {
    const file = join(root, "bind-denied.sb");
    await writeFile(file, profile, { mode: 0o600 });
    return runGroup(command(file, root), {
      cwd: cwd ?? root,
      env: { ...env, ...environment },
      timeoutMs: 100_000,
    });
  });
}

// The scratch environment's PATH has no node, which the guard probes need (prepareIsolation and the controls script both look for it).
const withPath = { PATH: process.env.PATH ?? "/usr/bin:/bin" };

async function attempt(kind: string, environment: Record<string, string> = {}) {
  const result = await sandboxed(
    (file) => [
      sandboxExec,
      "-f",
      file,
      process.execPath,
      "--no-install",
      probe,
      kind,
    ],
    environment,
  );
  const line = result.stdout
    .split("\n")
    .filter((text) => text.startsWith("{"))
    .at(-1);
  expect(
    line,
    `${kind}: exit ${result.exitCode}\n${result.stderr}`,
  ).toBeDefined();
  return JSON.parse(line as string) as Record<string, unknown>;
}

const refused = [
  "net.listen",
  "net.listen-options",
  "net.listen-4310",
  "net.listen-string",
  "http.listen",
  "https.listen",
  "dgram.bind",
  "Bun.serve",
  "Bun.listen",
  "Bun.udpSocket",
  "child_process.spawn",
  "child_process.spawnSync",
  "child_process.execFile",
  "child_process.execFileSync",
  "child_process.exec",
  "child_process.execSync",
  "child_process.fork",
  "Bun.spawn",
  "Bun.spawn-options",
  "Bun.spawnSync",
] as const;

it.runIf(hasSandbox).each(refused)(
  "throws, naming the test file, for %s",
  async (kind) => {
    const result = await attempt(kind);
    expect(result).toMatchObject({ kind, trapped: true, attempts: 1 });
    expect(String(result.message)).toContain(`probe:${kind}`);
    expect(String(result.message)).toContain("Port trap");
  },
  60_000,
);

// A named import of node:child_process is not rebound when the trap replaces the default object's properties (Bun), so it reaches the
// trap only through Bun.spawn and Bun.spawnSync, which node:child_process calls underneath. The trap must still record the attempt,
// and the call must fail (Node reports it in a result, an event or a callback; the probe reads each as a throw). Without the Bun
// wrappers these seven forms would start the controls: the load-bearing layer has its own mutant (T03).
const named = [
  "child_process.named-spawn",
  "child_process.named-spawnSync",
  "child_process.named-execFile",
  "child_process.named-execFileSync",
  "child_process.named-exec",
  "child_process.named-execSync",
  "child_process.named-fork",
] as const;

it.runIf(hasSandbox).each(named)(
  "records the attempt and fails the call, for a named import: %s",
  async (kind) => {
    const result = await attempt(kind);
    expect(result, JSON.stringify(result)).toMatchObject({
      kind,
      outcome: "threw",
      attempts: 1,
    });
  },
  60_000,
);

// The probe clears the variable it inherited before these attempts, so "1" can only be the trap's own doing; env.explicit gives the child
// an environment of its own without it.
it
  .runIf(hasSandbox)
  .each(["env.child_process", "env.Bun.spawnSync", "env.explicit"])(
  "puts the trap's variable in the environment of a child it lets through (%s)",
  async (kind) => {
    expect(await attempt(kind)).toMatchObject({
      kind,
      trapped: false,
      value: "1",
    });
  },
  60_000,
);

it.runIf(hasSandbox)(
  "lets an ephemeral port through, and records nothing",
  async () => {
    expect(await attempt("net.listen-ephemeral")).toMatchObject({
      trapped: false,
      value: "listened",
      attempts: 0,
    });
  },
  60_000,
);

// The guards fail closed: set, they stop the isolation controls; unset, they leave a leased run as it was.
it.runIf(hasSandbox)(
  "refuses to prepare the isolation controls while the trap's variable is set, and prepares them when it is not",
  async () => {
    const set = await attempt("guard.prepare", { [trapEnvironment]: "1" });
    expect(set).toMatchObject({ threw: true });
    expect(String(set.message)).toContain(trapEnvironment);
    expect(await attempt("guard.unset", withPath)).toMatchObject({
      threw: false,
      ran: "/usr/bin/lockf",
    });
  },
  60_000,
);

it.runIf(hasSandbox)(
  "makes the controls script exit 70 before it binds anything while the trap's variable is set",
  async () => {
    expect(
      await attempt("guard.script", { ...withPath, [trapEnvironment]: "1" }),
    ).toMatchObject({
      status: 70,
    });
  },
  60_000,
);

it("names one variable in the trap, in prepareIsolation and in the controls script, and two reserved ports", () => {
  expect(reservedPorts).toEqual([4310, 14310]);
  expect(readFileSync(join(harness, "src/isolation.ts"), "utf8")).toContain(
    `const portTrapVariable = "${trapEnvironment}";`,
  );
  expect(
    readFileSync(join(harness, "scripts/isolation-controls.mjs"), "utf8"),
  ).toContain(`process.env.${trapEnvironment} === "1"`);
});

// The setup file's afterEach: a test that catches the trap's error still fails, naming what it attempted.
const fixture = (name: string) =>
  sandboxed(
    (file) => [
      sandboxExec,
      "-f",
      file,
      process.execPath,
      "--bun",
      "--no-install",
      vitest,
      "run",
      "--config",
      join(harness, "test/support/fixtures/vitest.fixture-config.ts"),
      "--root",
      harness,
      name,
    ],
    { NO_COLOR: "1" },
  );

it.runIf(hasSandbox)(
  "fails a test that caught the trap's error, and passes one that attempted nothing",
  async () => {
    const swallowed = await fixture("swallow.fixture.ts");
    expect(
      swallowed.exitCode,
      `${swallowed.stdout}\n${swallowed.stderr}`,
    ).not.toBe(0);
    expect(`${swallowed.stdout}${swallowed.stderr}`).toContain(
      "The port trap fired 1 time(s)",
    );
    const control = await fixture("ok.fixture.ts");
    expect(control.exitCode, `${control.stdout}\n${control.stderr}`).toBe(0);
  },
  200_000,
);
