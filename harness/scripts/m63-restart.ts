// bun harness/scripts/m63-restart.ts <candidate bin> <rewrite bin> <rewrite receipt>
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import {
  type Candidate15Session,
  withCandidate15Runner,
} from "../src/index.ts";
import { loopbackPort } from "../src/listener.ts";
import { m63Driver } from "../src/m63-driver.ts";
import { provisionM63 } from "../src/m63-setup.ts";
import { readRewriteBuild } from "../src/rewrite/build.ts";
import {
  requireEmptyGroup,
  requireReleasedListener,
} from "../src/rewrite/process-evidence.ts";
import {
  type RewriteSession,
  withRewriteSession,
} from "../src/rewrite/session.ts";

const [binDirectory, bin, receipt] = process.argv.slice(2);
assert.ok(
  binDirectory && bin && receipt,
  "Supply both bin directories and the rewrite receipt",
);
const build = readRewriteBuild(bin, receipt);
const controller = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => controller.abort(new Error(name)));
const signal = AbortSignal.any([
  controller.signal,
  AbortSignal.timeout(90_000),
]);
const profile = "m63-a";
const passphrase = `Private fixture ${randomUUID()}`;
const listeners = new Map<number, number>();

async function prove(session: Candidate15Session | RewriteSession) {
  const candidate = "home" in session;
  const role = candidate ? "candidate" : "rewrite";
  if (candidate) {
    const init = await session.cliBytes(
      ["init", "--profile", profile, "--password-stdin", "--format", "json"],
      { stdin: `${passphrase}\n`, signal },
    );
    assert.equal(init.exitCode, 0);
  }
  const {
    database,
    port: previousPort,
    health,
    request,
    openSse,
    cliBytes,
  } = session;
  const previousPid = candidate
    ? listeners.get(previousPort)
    : session.serverPid;
  assert.ok(previousPid);
  const provisioned = await provisionM63(
    session,
    { role, profile, destination: "m63-b", passphrase, signal },
    candidate
      ? { root: dirname(session.home), home: session.home, database }
      : { root: session.root, database },
  );
  const token = provisioned.m63.credentials.get("owner");
  assert.ok(token);
  const headers = { authorization: `Bearer ${token}` };
  const base = `/profiles/${profile}`;
  const title = `Restart ${randomUUID()}`;
  const create = await request(`${base}/tasks`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ title }),
    signal,
  });
  assert.equal(create.status, 200);
  const { id } = (await create.json()) as { id: string };
  assert.ok(id);
  let stopped = false;
  const old = await openSse(`${base}/events`, {
    headers,
    signal,
    onEvidence(event) {
      if (event.kind === "stopped") stopped = true;
    },
  });
  assert.equal(old.kind, "stream");
  const observed = await m63Driver()({
    session: provisioned,
    input: { kind: "m63-restart" },
    signal,
  });
  assert.deepEqual(observed, { restarted: true });
  assert.ok(stopped);
  requireEmptyGroup(previousPid);
  requireReleasedListener(previousPort);
  const { port } = session;
  const pid = candidate ? listeners.get(port) : session.serverPid;
  assert.ok(pid);
  listeners.set(port, pid);
  assert.notEqual(pid, previousPid);
  assert.notEqual(port, previousPort);
  assert.equal(loopbackPort(pid), port);
  assert.equal(session.database, database);
  assert.notEqual(session.health, health);
  assert.deepEqual(session.health, health);
  const read = await request(`${base}/tasks/${id}`, { headers, signal });
  assert.equal(read.status, 200);
  assert.equal(((await read.json()) as { title: string }).title, title);
  const show = await cliBytes(
    [
      "show",
      id,
      "--profile",
      profile,
      "--credential-profile",
      "m63-owner",
      "--format",
      "json",
    ],
    { signal },
  );
  assert.equal(show.exitCode, 0, show.stderrBytes.toString());
  assert.equal(JSON.parse(show.stdoutBytes.toString()).task.title, title);
  // Candidate 15 reads Tasks directly. Diagnostics uses TODO_SERVER_URL and proves CLI routing.
  const diagnostics = await cliBytes(
    [
      "diagnostics",
      "--profile",
      profile,
      "--credential-profile",
      "m63-owner",
      "--format",
      "json",
    ],
    { signal },
  );
  assert.equal(diagnostics.exitCode, 0, diagnostics.stderrBytes.toString());
  const live = await request("/diagnostics", { headers, signal });
  assert.equal(live.status, 200);
  const run = JSON.parse(diagnostics.stdoutBytes.toString()).profiler.run_id;
  assert.ok(run);
  assert.equal(
    run,
    ((await live.json()) as { profiler: { run_id: string } }).profiler.run_id,
  );
  let streamPort: number | undefined;
  const events = await openSse(`${base}/events`, {
    headers,
    signal,
    onEvidence(event) {
      if (event.kind === "started") streamPort = event.port;
    },
  });
  assert.equal(events.kind, "stream");
  try {
    assert.equal(streamPort, port);
    const ready = await events.stream.read();
    assert.equal(ready.kind, "frame");
    assert.equal(ready.frame.event, "ready");
  } finally {
    await events.stream.close();
  }
  console.log(
    JSON.stringify({
      role,
      previousPid,
      previousPort,
      pid,
      port,
      persisted: true,
      http: read.status,
      cli: show.exitCode,
      diagnostics: diagnostics.exitCode,
      sse: "ready",
    }),
  );
}

await withCandidate15Runner(
  {
    binDirectory,
    signal,
    onListen(pid, port) {
      listeners.set(port, pid);
    },
  },
  (runner) => runner.withSession(prove),
);
await withRewriteSession(
  { build, profileName: profile, passphrase, signal, report() {} },
  prove,
);
for (const [port, pid] of listeners) {
  requireEmptyGroup(pid);
  requireReleasedListener(port);
}
console.log("Both restart proofs passed and all listeners were released.");
