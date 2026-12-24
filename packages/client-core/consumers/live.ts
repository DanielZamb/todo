import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { CONTRACT_ID, NotFound } from "@todo/contract";
import { provisioningSocketPath } from "@todo/contract/provisioning";
import { ProfileId, TaskId } from "@todo/domain";
import { Schema } from "effect";
import { type createClient, HttpRefusal } from "../src/index.ts";
import {
  local,
  privateMode,
  proveIndependentEndpoint,
  proveInvalidFrames,
} from "./real-provisioning.ts";
import { stockProcess } from "./stock-process.ts";
import { proveLiveWrite } from "./write-proof.ts";

const [serverBinary, seedBinary] = process.argv.slice(2);
assert.ok(serverBinary && seedBinary && process.env.HOME);
const home = realpathSync(process.env.HOME);
const base = "é";
const padding = 103 - Buffer.byteLength(join(home, base, "one.sock"));
assert.ok(padding >= 0);
const privateDirectory = join(home, `${base}${"x".repeat(padding)}`);
mkdirSync(privateDirectory, { mode: 0o700 });
const one = join(privateDirectory, "one");
const two = join(privateDirectory, "two");
const over = join(privateDirectory, "wide");
assert.equal(Buffer.byteLength(provisioningSocketPath(one)), 103);
assert.equal(Buffer.byteLength(provisioningSocketPath(two)), 103);
assert.equal(Buffer.byteLength(provisioningSocketPath(over)), 104);

const primaryPass = randomUUID();
const secondaryPass = randomUUID();
const diagnostic =
  "Provisioning socket path uses 104 UTF-8 bytes. macOS requires fewer than 104 bytes.";
const processes: ReturnType<typeof stockProcess>[] = [];
const ports = new Set<string>();
function caller(path: string) {
  return local(path, {
    http: async (request) => {
      const url = new URL(request.url);
      assert.equal(url.hostname, "127.0.0.1");
      if (!ports.has(url.port)) {
        ports.add(url.port);
        console.log(
          JSON.stringify({
            port: Number(url.port),
            loopback: true,
            requestedPort: 0,
          }),
        );
      }
      return fetch(request, { redirect: "error" });
    },
  });
}
function start(path: string) {
  assert.ok(serverBinary);
  const launch = stockProcess(serverBinary, path);
  processes.push(launch);
  return launch;
}
async function signedIn(
  client: ReturnType<typeof createClient>,
  passphrase: string,
) {
  return (
    await client
      .setScope({ credential: null, profile: null })
      .request((api) => api.signIn.signIn({ payload: { passphrase } }))
  ).credential;
}
async function showMissing(
  client: ReturnType<typeof createClient>,
  credential: string,
  selected: string,
) {
  const scope = client.setScope({
    profile: ProfileId.make(selected),
    credential,
  });
  try {
    await scope.request((api, profile) =>
      api.tasks.show({
        params: { profile, task: TaskId.make("missing-task") },
      }),
    );
  } catch (error) {
    if (!(error instanceof HttpRefusal) || error.status !== 404) throw error;
    return (
      Schema.decodeUnknownSync(NotFound)(error.body).details?.profile.id ?? null
    );
  }
  throw new Error("Expected the target Task to be absent");
}
function socketMode(path: string) {
  const socket = lstatSync(provisioningSocketPath(path));
  assert.equal(socket.isSocket(), true);
  assert.equal(socket.mode & privateMode, 0o600);
}
try {
  const refused = stockProcess(serverBinary, over);
  assert.equal(await refused.status, 1);
  assert.equal(refused.stdout, "");
  assert.equal(refused.stderr.trim(), `todo-server: ${diagnostic}`);
  assert.equal(
    lstatSync(provisioningSocketPath(over), { throwIfNoEntry: false }),
    undefined,
  );
  await assert.rejects(caller(over).connect(), {
    code: "server_required",
    exitCode: 1,
    message: diagnostic,
  });

  const primary = caller(one);
  const first = await primary.connect({ start: async () => start(one) });
  assert.equal(first.health.contract, CONTRACT_ID);
  assert.equal(first.health.contract_major, 1);
  assert.equal(first.endpoint.build, first.health.build);
  const warm = await caller(one).connect({
    start: async () => assert.fail("Unexpected restart"),
  });
  assert.deepEqual(warm.endpoint, first.endpoint);
  assert.equal(processes.length, 1);
  const primaryProcess = processes[0];
  assert.ok(primaryProcess);
  const announcement = JSON.parse(primaryProcess.stdout);
  assert.equal(announcement.port, first.endpoint.port);
  assert.equal(announcement.build, first.endpoint.build);
  socketMode(one);
  assert.equal(lstatSync(privateDirectory).mode & privateMode, 0o700);

  await proveInvalidFrames(one, primaryPass);
  await assert.rejects(
    primary.initialize({ profile: "N".repeat(8193), passphrase: primaryPass }),
    {
      code: "invalid_args",
      exitCode: 2,
      message: "Profile names have at most 200 characters.",
    },
  );
  await assert.rejects(
    primary.initialize({ profile: "no-profile", passphrase: primaryPass }),
    {
      code: "auth_required",
      exitCode: 3,
      message: "invalid or expired session",
    },
  );
  const ownerA = await signedIn(first.client, primaryPass);
  assert.deepEqual(await primary.initialize({ profile: "alpha" }), {
    kind: "initialized",
  });
  await proveIndependentEndpoint(one, first.endpoint.port);
  assert.equal(await showMissing(first.client, ownerA, "held"), "held");
  for (const absent of ["trailing", "truncated", "second-init", "no-profile"])
    assert.equal(await showMissing(first.client, ownerA, absent), null, absent);

  const secondary = caller(two);
  const second = await secondary.connect({ start: async () => start(two) });
  assert.notEqual(second.endpoint.port, first.endpoint.port);
  socketMode(two);
  await assert.rejects(signedIn(second.client, primaryPass), { status: 401 });
  assert.deepEqual(
    await secondary.initialize({ profile: "beta", passphrase: secondaryPass }),
    { kind: "initialized" },
  );
  const ownerB = await signedIn(second.client, secondaryPass);
  assert.equal(await showMissing(first.client, ownerA, "alpha"), "alpha");
  assert.equal(await showMissing(second.client, ownerB, "beta"), "beta");
  assert.equal(await showMissing(first.client, ownerA, "beta"), null);
  assert.equal(await showMissing(second.client, ownerB, "alpha"), null);

  const trace = await proveLiveWrite(first.endpoint.port, ownerA);
  await primaryProcess.stop();
  const recording = join(
    privateDirectory,
    "diagnostic-recordings",
    "recordings.db",
  );
  const serverRecords = [recording, `${recording}-wal`]
    .flatMap((path) =>
      lstatSync(path, { throwIfNoEntry: false })
        ? [readFileSync(path, "utf8")]
        : [],
    )
    .join("");
  const row = new RegExp(
    `"process_role":"server","request_id":"${trace.request_id}"[^{}]*?"stage":"([^"]+)"[^{}]*?"trace_id":"${trace.trace_id}"`,
    "gu",
  );
  const joinedServerStages = [
    ...new Set([...serverRecords.matchAll(row)].map((match) => match[1])),
  ].sort();
  assert.ok(
    joinedServerStages.includes("handler"),
    "Expected the server handler to carry the client trace and request IDs",
  );
  assert.ok(
    joinedServerStages.includes("encoding"),
    "Expected server encoding to carry the client trace and request IDs",
  );
  for (const secret of [primaryPass, secondaryPass, ownerA, ownerB]) {
    assert.equal(serverRecords.includes(secret), false);
    assert.ok(
      processes.every(
        (p) => !p.stdout.includes(secret) && !p.stderr.includes(secret),
      ),
    );
  }

  const fixture = spawnSync(seedBinary, [], {
    env: {
      HOME: home,
      USERPROFILE: home,
      TMPDIR: process.env.TMPDIR,
      TODO_DB: one,
    },
    timeout: 3000,
    stdio: "ignore",
  });
  assert.equal(fixture.status, 0);
  const again = await primary.connect({ start: async () => start(one) });
  assert.deepEqual(await primary.initialize({ profile: "L".repeat(8193) }), {
    kind: "initialized",
  });
  assert.equal(
    await showMissing(again.client, ownerA, "legacy-id"),
    "legacy-id",
  );
  console.log(
    JSON.stringify({
      socketBytes: [103, 103, 104],
      startupRefusal: 1,
      isolatedProfiles: ["alpha", "beta"],
      malformed: ["trailing", "truncated"],
      concurrentEndpoint: true,
      legacySelector: 8193,
      build: first.health.build,
      contract: first.health.contract,
      trace,
      joinedServerStages,
    }),
  );
} finally {
  await Promise.all(processes.map((server) => server.stop()));
}
