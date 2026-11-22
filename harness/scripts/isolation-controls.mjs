import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { withCleanup } from "../src/cleanup-error.mjs";

// P1 13717444: a port-free run (the port trap sets this variable for every child it lets through) must never start the controls, which
// listen on 14310. This fails closed: it exits before anything is bound, and can only stop a proof, never pass one.
if (process.env.TODO_PORT_TRAP === "1") {
  process.stderr.write(
    "The isolation controls listen on 14310 and need the 14310 lease: TODO_PORT_TRAP is set, so this is a port-free run.\n",
  );
  process.exit(70);
}

const [mode, profile, marker, ephemeral, legacyHome, futureHome] =
  process.argv.slice(2);
const protectedPaths = [legacyHome];
const run = promisify(execFile);
const script = new URL(import.meta.url).pathname;
const sandbox = "/usr/bin/sandbox-exec";

function connect(host, port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port });
    socket.setTimeout(2000, () => {
      socket.destroy();
      reject(new Error(`No control result for ${host}:${port}`));
    });
    socket.once("error", (error) => resolve(error.code));
    socket.once("connect", () => {
      socket.destroy();
      resolve("connected");
    });
  });
}

async function controls() {
  assert.equal(await connect("127.0.0.1", 14310), "EPERM");
  assert.equal(await connect("1.1.1.1", 80), "EPERM");
  assert.equal(await connect("127.0.0.1", Number(ephemeral)), "connected");
  for (const path of protectedPaths) {
    assert.throws(() => realpathSync.native(join(path, marker)), {
      code: "EPERM",
    });
  }
  if (futureHome) {
    assert.throws(() => mkdirSync(futureHome, { mode: 0o700 }), {
      code: "EPERM",
    });
    console.log("future Todo HOME mkdir: EPERM");
  }
}

async function listen(server, port) {
  return await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      resolve(server.address().port);
    });
  });
}

if (mode === "inherited") {
  await controls();
  console.log("inherited: all four controls reproduced");
} else if (mode === "inside") {
  await controls();
  console.log(
    "direct: reserved port EPERM, external EPERM, ephemeral connected, protected marker path resolution EPERM",
  );
  console.log(
    execFileSync(
      process.execPath,
      [
        script,
        "inherited",
        profile,
        marker,
        ephemeral,
        ...protectedPaths,
        ...(futureHome ? [futureHome] : []),
      ],
      {
        encoding: "utf8",
        timeout: 10000,
      },
    ).trim(),
  );
} else if (
  mode === "outside" ||
  mode === "outside-cli" ||
  mode === "outside-electron"
) {
  const reserved = createServer((socket) => socket.end());
  const allowed = createServer((socket) => socket.end());
  const exerciseControls = async () => {
    if (futureHome) {
      assert.throws(() => lstatSync(futureHome), { code: "ENOENT" });
      console.log("outside: future Todo HOME absent before controls");
    }
    await listen(reserved, 14310);
    const port = await listen(allowed, 0);
    assert.notEqual(port, 4310);
    assert.notEqual(port, 14310);
    assert.equal(await connect("127.0.0.1", 14310), "connected");
    console.log("outside: owned reserved listener connected");
    const args = [
      "inside",
      profile,
      marker,
      String(port),
      ...protectedPaths,
      ...(futureHome ? [futureHome] : []),
    ];
    if (mode !== "outside") {
      console.log(
        JSON.stringify({ command: process.execPath, args: [script, ...args] }),
      );
      await new Promise((resolve, reject) => {
        process.stdin.on("end", resolve).on("error", reject).resume();
      });
    } else {
      const result = await run(
        sandbox,
        ["-f", profile, process.execPath, script, ...args],
        { timeout: 15000 },
      );
      console.log(result.stdout.trim());
    }
  };
  await withCleanup(
    exerciseControls,
    () => reserved.close(),
    () => allowed.close(),
    () => {
      if (futureHome) {
        assert.throws(() => lstatSync(futureHome), { code: "ENOENT" });
        console.log("outside: future Todo HOME absent after controls");
      }
    },
  );
} else {
  throw new Error("Expected isolation control mode");
}
