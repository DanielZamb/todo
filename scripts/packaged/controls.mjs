// The five section 5 isolation controls. Run with node, not bun: bun reports a
// sandbox denial as ECONNREFUSED, which looks the same as nothing listening.
//
//   node controls.mjs <profile> <home>
//
// Control 1 binds an owned listener on port 14310, so the caller must hold the
// 14310 lease. The script never probes port 4310. Exit 0 only when all pass.
import { spawn, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";

const [first, second, third, role] = process.argv.slice(2);

function tryConnect(host, port, ms = 2000) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve("TIMEOUT");
    }, ms);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve("CONNECTED");
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      resolve(error.code ?? String(error));
    });
  });
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((client) => client.destroy());
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function observeInside(loopbackPort, home, withChild) {
  const seen = {
    blocked14310: await tryConnect("127.0.0.1", 14310),
    external: await tryConnect("1.1.1.1", 80),
    loopback: await tryConnect("127.0.0.1", Number(loopbackPort)),
    read: (() => {
      try {
        readdirSync(join(home, ".todo-cli"));
        return "READ";
      } catch (error) {
        return error.code ?? String(error);
      }
    })(),
  };
  if (withChild) {
    const child = spawnSync(
      process.execPath,
      [process.argv[1], "--inside", loopbackPort, home, "child"],
      { encoding: "utf8", timeout: 15000 },
    );
    seen.child =
      child.status === 0
        ? JSON.parse(child.stdout)
        : { error: child.stderr, status: child.status };
  }
  return seen;
}

if (first === "--inside") {
  const seen = await observeInside(second, third, role === "parent");
  process.stdout.write(`${JSON.stringify(seen)}\n`);
  process.exit(0);
}

const profile = first;
const home = second;
if (!profile || !home) {
  console.error("usage: controls.mjs <profile> <home>");
  process.exit(2);
}

let owned;
try {
  owned = await listen(14310);
} catch (error) {
  console.error(
    `controls: cannot bind 14310 (${error.code}); the 14310 lease is not held`,
  );
  process.exit(1);
}
const loopback = await listen(0);
const loopbackPort = String(loopback.address().port);
const outside14310 = await tryConnect("127.0.0.1", 14310);
const child = spawn(
  "/usr/bin/sandbox-exec",
  [
    "-f",
    profile,
    process.execPath,
    process.argv[1],
    "--inside",
    loopbackPort,
    home,
    "parent",
  ],
  { detached: true, stdio: ["ignore", "pipe", "pipe"] },
);
let stdout = "";
let stderr = "";
child.stdout.on("data", (chunk) => {
  stdout += chunk;
});
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});
const timer = setTimeout(() => {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {}
}, 45000);
const code = await new Promise((resolve) => {
  child.once("close", (exit) => resolve(exit));
});
clearTimeout(timer);
try {
  process.kill(-child.pid, "SIGKILL");
} catch {}
owned.close();
loopback.close();

let inner;
try {
  inner = JSON.parse(stdout);
} catch {
  inner = {};
}
const refused = (value) => value === "EPERM" || value === "EACCES";
const checks = {
  c1_outside_connects_14310: outside14310 === "CONNECTED",
  c1_inside_14310_refused: inner.blocked14310 === "EPERM",
  c2_inside_external_refused: inner.external === "EPERM",
  c3_inside_loopback_connects: inner.loopback === "CONNECTED",
  c4_inside_read_refused: refused(inner.read),
  c5_child_14310_refused: inner.child?.blocked14310 === "EPERM",
  c5_child_external_refused: inner.child?.external === "EPERM",
  c5_child_loopback_connects: inner.child?.loopback === "CONNECTED",
  c5_child_read_refused: refused(inner.child?.read),
};
const passed = Object.values(checks).every(Boolean) && code === 0;
process.stdout.write(
  `${JSON.stringify({ insideExit: code, stderr, outside14310, inner, checks, passed }, null, 1)}\n`,
);
process.exit(passed ? 0 : 1);
