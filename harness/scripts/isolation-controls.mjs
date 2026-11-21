import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";

const [mode, profile, marker, ephemeral, ...protectedPaths] =
  process.argv.slice(2);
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
      [script, "inherited", profile, marker, ephemeral, ...protectedPaths],
      {
        encoding: "utf8",
        timeout: 10000,
      },
    ).trim(),
  );
} else if (mode === "outside") {
  const reserved = createServer((socket) => socket.end());
  const allowed = createServer((socket) => socket.end());
  try {
    await listen(reserved, 14310);
    const port = await listen(allowed, 0);
    assert.notEqual(port, 4310);
    assert.notEqual(port, 14310);
    assert.equal(await connect("127.0.0.1", 14310), "connected");
    console.log("outside: owned reserved listener connected");
    const result = await run(
      sandbox,
      [
        "-f",
        profile,
        process.execPath,
        script,
        "inside",
        profile,
        marker,
        String(port),
        ...protectedPaths,
      ],
      { timeout: 15000 },
    );
    console.log(result.stdout.trim());
  } finally {
    reserved.close();
    allowed.close();
  }
} else {
  throw new Error("Expected isolation control mode");
}
