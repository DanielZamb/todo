import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  fstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [command, ...args] = process.argv.slice(2);
const credential = join(process.env.HOME, "fixture-session");
const credentialValue = "fixture-only";
const launchFd = 3;
// A quiet server, like the product's, inherits no launch file.
const quiet = command === "server" && args.includes("socket");
if (!quiet) assert.equal(fstatSync(launchFd).isFile(), true);
const root = dirname(process.env.TODO_DB);
const receipt = (id) => join(root, `server-${id}.json`);

if (command === "server") {
  assert.equal(process.env.TODO_PORT, "0");
  assert.equal(process.env.TODO_DB, join(process.cwd(), "todo.db"));
  assert.equal(readFileSync(credential, "utf8"), credentialValue);
  const id = args[0];
  if (id === "two") {
    process.chdir(process.env.HOME);
    process.on("SIGTERM", () => {});
  }
  const server = createServer((_request, response) =>
    response.end('{"service":"cli-fixture"}'),
  );
  // The product's server publishes its endpoint as a Unix socket beside the database.
  if (quiet) createNetServer().listen(`${process.env.TODO_DB}.sock`);
  server.listen(0, "127.0.0.1", async () => {
    const { port } = server.address();
    assert.notEqual(port, 4310);
    assert.notEqual(port, 14310);
    writeFileSync(process.env.TODO_DB, "fixture database");
    const json = JSON.stringify({ pid: process.pid, port });
    const path = receipt(id);
    const pending = `${path}.tmp`;
    if (id === "one" && args[1] === "split-receipt") {
      writeFileSync(pending, "");
      writeFileSync(join(root, "receipt-listener.json"), json);
      mkdirSync(join(root, "receipt-open"));
      const deadline = performance.now() + 2500;
      while (!existsSync(join(root, "finish-receipt"))) {
        assert.ok(performance.now() < deadline, "receipt publication stalled");
        await delay(10);
      }
      appendFileSync(pending, json);
    } else {
      writeFileSync(pending, json);
    }
    renameSync(pending, path);
  });
  // An external test failure cannot leave a permanent listener.
  setTimeout(() => process.exit(0), 15_000).unref();
} else if (command === "start") {
  writeFileSync(join(root, "cli-pid"), String(process.pid));
  writeFileSync(credential, credentialValue, { mode: 0o600 });
  for (const id of ["one", "two"]) {
    spawn(
      process.execPath,
      [import.meta.filename, "server", id, ...args.slice(1)],
      {
        detached: true,
        stdio: ["ignore", "ignore", "ignore", launchFd],
      },
    ).unref();
  }
  const deadline = performance.now() + 2500;
  while (!["one", "two"].every((id) => existsSync(receipt(id)))) {
    assert.ok(performance.now() < deadline, "fixture failed to start");
    await delay(10);
  }
  if (args[0] === "crash") process.kill(process.pid, "SIGKILL");
  if (args[0] === "hold") await delay(10_000);
  process.stdout.write('{"status":"ready"}\n');
} else if (command === "start-quiet") {
  writeFileSync(join(root, "cli-pid"), String(process.pid));
  writeFileSync(credential, credentialValue, { mode: 0o600 });
  for (const id of ["one", "two"]) {
    spawn(process.execPath, [import.meta.filename, "server", id, "socket"], {
      detached: true,
      stdio: ["ignore", "ignore", "ignore"],
    }).unref();
  }
  const deadline = performance.now() + 2500;
  while (!["one", "two"].every((id) => existsSync(receipt(id)))) {
    assert.ok(performance.now() < deadline, "fixture failed to start");
    await delay(10);
  }
  process.stdout.write('{"status":"ready"}\n');
} else if (command === "argv" || command === "argv-quiet") {
  assert.equal(readFileSync(0, "utf8"), "fixture-only\n");
  process.stdout.write(`${JSON.stringify({ args })}\n`);
  if (command === "argv") process.stderr.write("notice\n");
} else if (command === "error") {
  process.stdout.write(
    '{"error":{"code":"fixture_refusal","message":"No change","details":{"count":0,"latest":null}}}\n',
  );
  process.exitCode = 4;
} else if (command === "malformed") {
  process.stdout.write('{"unfinished":\n');
} else if (command === "bytes") {
  process.stdout.write(Buffer.from([0xff, 0x0a, 0x00]));
  process.stderr.write(Buffer.from([0xef, 0xbb, 0xbf, 0x0d, 0x0a]));
} else {
  throw new Error("Unknown fixture command");
}
