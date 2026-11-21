import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createConnection, createServer } from "node:net";
import { dirname, join } from "node:path";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningReply,
  type ProvisioningRequest,
  provisioningPayloadLimit,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import { loadPackagedEngine, type StoreOptions } from "@todo/store";
import { Effect } from "effect";
import {
  matchesStagedSocket,
  stageCandidates,
} from "../../src/provisioning/listener.ts";
import { openAuthorityRuntime } from "../../src/provisioning/runtime.ts";

type Runtime = Effect.Success<ReturnType<typeof openAuthorityRuntime>>;
export const walByteLimit = 64 * 1024 * 1024;

export function privateDirectory(path: string) {
  mkdirSync(path, { mode: 0o700, recursive: true });
  return realpathSync(path);
}

export const useRuntime = <A>(
  path: string,
  run: (runtime: Runtime) => Promise<A>,
  options: Parameters<typeof openAuthorityRuntime>[1] = {},
  storage: Pick<StoreOptions, "observe"> = {},
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const runtime = yield* openAuthorityRuntime(
          { path, walByteLimit, ...storage },
          options,
        );
        return yield* Effect.promise(() => run(runtime));
      }),
    ),
  );

export function controlDatabase(path: string, run: (db: Database) => void) {
  loadPackagedEngine();
  const db = new Database(path, { readwrite: true, strict: true });
  try {
    if (!("function" in db) || typeof db.function !== "function")
      throw new Error("Expected SQLite to support the Writer guard");
    db.function("domain_write_allowed", () => 1);
    run(db);
  } finally {
    db.close(true);
  }
}

function exchange(path: string, frame?: Uint8Array) {
  return new Promise<ProvisioningReply>((resolve, reject) => {
    const parts: Buffer[] = [];
    const socket = createConnection({ path });
    socket.setTimeout(4000, () =>
      socket.destroy(new Error("Socket exchange timed out")),
    );
    socket.once("error", reject);
    if (frame)
      socket.once("connect", () => {
        // Split the header and payload across writes.
        socket.write(frame.subarray(0, 2));
        socket.end(frame.subarray(2), () => frame.fill(0));
      });
    socket.on("data", (part: Buffer) => parts.push(part));
    socket.once("end", () => {
      try {
        resolve(
          decodeProvisioningFrame(ProvisioningReply, Buffer.concat(parts)),
        );
      } catch (error) {
        reject(error);
      }
    });
  });
}

export const init = (
  path: string,
  request: Omit<Extract<ProvisioningRequest, { kind: "init" }>, "kind">,
) => exchange(path, encodeProvisioningFrame({ kind: "init", ...request }));

const initialized = { kind: "initialized" };

function assertPrivateSocket(path: string) {
  const socket = lstatSync(path);
  const directory = lstatSync(dirname(path));
  assert.equal(socket.isSocket(), true);
  assert.equal(socket.uid, process.getuid?.());
  assert.equal(socket.mode & 0o7777, 0o600);
  assert.equal(socket.nlink, 2);
  assert.equal(directory.isDirectory(), true);
  assert.equal(directory.uid, process.getuid?.());
  assert.equal(directory.mode & 0o7777, 0o700);
}

function actualStage(db: string) {
  const socket = lstatSync(provisioningSocketPath(db), { bigint: true });
  const uid = BigInt(process.getuid?.() ?? -1);
  const match = stageCandidates(db).find((stage) =>
    matchesStagedSocket(
      lstatSync(join(stage, "s"), { bigint: true, throwIfNoEntry: false }),
      socket,
      uid,
    ),
  );
  assert.ok(match);
  const bound = lstatSync(join(match, "s"), { bigint: true });
  assert.equal(Buffer.byteLength(join(match, "s"), "utf8") < 104, true);
  assert.equal(matchesStagedSocket(bound, socket, uid + 1n), false);
  return match;
}

async function proveIneligibleProcess(
  home: string,
  path: string,
  node: string,
) {
  const ino = lstatSync(path).ino;
  const probe = `
    const {lstatSync} = require('node:fs');
    const {createConnection} = require('node:net');
    const path = process.argv[1];
    try { lstatSync(path); process.exit(11); }
    catch (error) { if (error.code !== 'EACCES') process.exit(12); }
    const conn = createConnection(path);
    conn.on('connect', () => process.exit(13));
    conn.on('error', error => process.exit(error.code === 'EACCES' ? 0 : 14));
  `;
  chmodSync(home, 0o600);
  try {
    const result = spawnSync(node, ["-e", probe, path], { timeout: 3000 });
    assert.equal(result.status, 0);
    assert.equal(result.signal, null);
  } finally {
    chmodSync(home, 0o700);
  }
  assert.equal(lstatSync(path).ino, ino);
  assert.deepEqual(await init(path, { profile: "eligible" }), initialized);
}

async function assertMalformed(path: string, passphrase: string) {
  const good = encodeProvisioningFrame({
    kind: "init",
    profile: "malformed",
    passphrase,
  });
  const trailing = Buffer.concat([good, Buffer.from([32])]);
  const truncated = good.slice(0, -1);
  good.fill(0);
  const oversized = Buffer.alloc(4);
  oversized.writeUInt32BE(provisioningPayloadLimit + 1);
  const invalidUtf8 = Uint8Array.of(0, 0, 0, 1, 255);
  const extra = {
    kind: "init",
    profile: "malformed",
    passphrase,
    extra: true,
  } satisfies ProvisioningRequest & { extra: boolean };
  for (const bad of [
    trailing,
    truncated,
    oversized,
    invalidUtf8,
    encodeProvisioningFrame(extra),
  ])
    assert.deepEqual(await exchange(path, bad), {
      kind: "refused",
      code: "invalid_request",
    });

  const active = createConnection(path);
  await new Promise<void>((resolve, reject) => {
    active.once("error", reject);
    active.once("connect", () => {
      active.write(Buffer.from([0]));
      // Wait for the server's accept before asking another connection for a slot.
      setTimeout(resolve, 30);
    });
  });
  try {
    assert.deepEqual(await exchange(path), { kind: "refused", code: "busy" });
  } finally {
    const closed = new Promise<void>((resolve) =>
      active.once("close", () => resolve()),
    );
    active.destroy();
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

export async function provisioningCases(
  home: string,
  passphrase: string,
  node: string,
) {
  const app = privateDirectory(join(home, "app"));
  const primary = join(app, "one");
  const sibling = join(app, "two");
  const separate = join(privateDirectory(join(home, "other")), "one");
  const line = passphrase;
  await useRuntime(primary, async ({ provisioning, store }) => {
    assertPrivateSocket(provisioning.path);
    assert.equal(
      provisioning.path,
      provisioningSocketPath(realpathSync(primary)),
    );
    await proveIneligibleProcess(home, provisioning.path, node);
    await assertMalformed(provisioning.path, passphrase);
    assert.equal(
      store.readCut((lease) => lease.all("SELECT 1 FROM owner")).value.length,
      0,
    );
    assert.equal(
      store.readCut((lease) =>
        lease.all("SELECT 1 FROM profiles WHERE id = 'malformed'"),
      ).value.length,
      0,
    );
    assert.deepEqual(
      await init(provisioning.path, {
        profile: "bad",
        passphrase: line.slice(0, 1),
      }),
      { kind: "refused", code: "invalid_passphrase" },
    );
    assert.deepEqual(
      await init(provisioning.path, { profile: "work", passphrase: line }),
      {
        kind: "initialized",
        operation_position: { generation: "initial", seq: 2 },
      },
    );
    assert.deepEqual(
      store.readCut((lease) =>
        lease.all(
          "SELECT seq, json_extract(event, '$.kind') AS kind FROM op_log ORDER BY seq",
        ),
      ).value,
      [
        { seq: 1, kind: "AuthAttemptRejected" },
        { seq: 2, kind: "AuthChanged" },
      ],
    );
    assert.deepEqual(
      await init(provisioning.path, { profile: "work" }),
      initialized,
    );
    assert.deepEqual(
      await init(provisioning.path, { profile: "second", passphrase: line }),
      { kind: "refused", code: "owner_exists" },
    );
    assert.deepEqual(
      await init(provisioning.path, { profile: "personal" }),
      initialized,
    );
    assert.deepEqual(await init(provisioning.path, { profile: "" }), {
      kind: "refused",
      code: "invalid_profile",
      reason: "empty",
    });

    await useRuntime(
      sibling,
      async ({ provisioning: second, store: other }) => {
        assert.notEqual(second.path, provisioning.path);
        assert.notEqual(
          actualStage(store.databasePath),
          actualStage(other.databasePath),
        );
        assertPrivateSocket(second.path);
        assert.deepEqual(
          await init(second.path, { profile: "isolated" }),
          initialized,
        );
        assert.deepEqual(
          other.readCut((lease) =>
            lease.all("SELECT id FROM profiles ORDER BY id"),
          ).value,
          [{ id: "isolated" }],
        );
        assert.deepEqual(
          store.readCut((lease) =>
            lease.all("SELECT id FROM profiles ORDER BY id"),
          ).value,
          [{ id: "eligible" }, { id: "personal" }, { id: "work" }],
        );
      },
    );
    await useRuntime(separate, async ({ provisioning: second }) => {
      assert.notEqual(dirname(second.path), dirname(provisioning.path));
      assertPrivateSocket(second.path);
      assert.deepEqual(
        await init(second.path, { profile: "second-home-dir" }),
        initialized,
      );
    });
  });

  const legacy = "L".repeat(8193);
  controlDatabase(primary, (db) =>
    db
      .query("INSERT INTO profiles VALUES (?,?,?,?)")
      .run(
        "legacy-id",
        legacy,
        new Date().toISOString(),
        new Date().toISOString(),
      ),
  );
  await useRuntime(primary, async ({ provisioning }) => {
    assert.deepEqual(
      await init(provisioning.path, { profile: legacy }),
      initialized,
    );
    assert.deepEqual(
      await init(provisioning.path, { profile: "N".repeat(8193) }),
      { kind: "refused", code: "invalid_profile", reason: "too_long" },
    );
  });

  const failedProfile = join(app, "partial");
  await useRuntime(failedProfile, async ({ provisioning }) => {
    assert.deepEqual(
      await init(provisioning.path, { profile: "N".repeat(8193), passphrase }),
      { kind: "refused", code: "invalid_profile", reason: "too_long" },
    );
  });
  await useRuntime(failedProfile, async ({ provisioning, authority }) => {
    assert.deepEqual(
      await init(provisioning.path, { profile: "retry", passphrase }),
      { kind: "refused", code: "owner_exists" },
    );
    assert.equal((await authority.signIn(passphrase)).kind, "issued");
    assert.deepEqual(
      await init(provisioning.path, { profile: "retry" }),
      initialized,
    );
  });

  return primary;
}

export async function socketBoundaryCases(home: string) {
  const filler = "x".repeat(103 - Buffer.byteLength(join(home, "é", "d.sock")));
  if (filler.length === 0) throw new Error("Expected a short canonical HOME");
  const exactParent = privateDirectory(join(home, `é${filler}`));
  const p103 = join(exactParent, "d");
  const p104 = join(exactParent, "de");
  assert.equal(Buffer.byteLength(provisioningSocketPath(p103)), 103);
  assert.equal(Buffer.byteLength(provisioningSocketPath(p104)), 104);
  await useRuntime(p103, async ({ provisioning }) => {
    assert.equal(provisioning.path, provisioningSocketPath(p103));
    assertPrivateSocket(provisioning.path);
    assert.equal(Buffer.byteLength(join(actualStage(p103), "s"), "utf8"), 103);
    assert.deepEqual(
      await init(provisioning.path, { profile: "edge" }),
      initialized,
    );
  });
  await assert.rejects(
    useRuntime(p104, async () =>
      assert.fail("A 104-byte path reached service startup"),
    ),
    /Provisioning socket path uses 104 UTF-8 bytes\. macOS requires fewer than 104 bytes\./,
  );
  assert.equal(existsSync(provisioningSocketPath(p104)), false);

  const db = join(privateDirectory(join(home, "swap")), "a");
  const publicPath = provisioningSocketPath(db);
  let replacement: ReturnType<typeof lstatSync> | undefined;
  await useRuntime(db, async ({ provisioning }) => {
    renameSync(provisioning.path, `${provisioning.path}.moved`);
    writeFileSync(publicPath, "replacement", { mode: 0o600, flag: "wx" });
    replacement = lstatSync(publicPath);
  });
  assert.equal(lstatSync(publicPath).ino, replacement?.ino);
  assert.equal(readFileSync(publicPath, "utf8"), "replacement");

  const boundary = ["regular file", "symlink", "directory"] as const;
  for (const [index, kind] of boundary.entries()) {
    const path = join(dirname(db), String(index));
    const socket = provisioningSocketPath(path);
    if (kind === "regular file") writeFileSync(socket, "untouched");
    else if (kind === "symlink") symlinkSync(publicPath, socket);
    else mkdirSync(socket);
    const before = lstatSync(socket);
    await assert.rejects(
      useRuntime(path, async () => assert.fail("Unexpected listen")),
      (error: unknown) =>
        error instanceof Error &&
        error.message.includes(
          `Refusing provisioning path ${socket}: ${kind}.`,
        ),
    );
    assert.equal(lstatSync(socket).ino, before.ino);
    if (kind === "regular file")
      assert.equal(readFileSync(socket, "utf8"), "untouched");
  }
  await stageBoundaryCases(dirname(db));
}

async function leaveSocketLink(bind: string, link: string, mode = 0o600) {
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(bind, resolve);
  });
  try {
    chmodSync(bind, mode);
    linkSync(bind, link);
  } finally {
    await new Promise<void>((resolve, reject) =>
      listener.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

async function stageBoundaryCases(parent: string) {
  for (const kind of ["mode", "inode"]) {
    const db = join(parent, kind);
    const [first] = stageCandidates(db);
    assert.ok(first);
    mkdirSync(first, { mode: 0o700 });
    const path = join(first, "s");
    const publicPath = provisioningSocketPath(db);
    await leaveSocketLink(
      join(parent, "stale"),
      publicPath,
      kind === "mode" ? 0o660 : 0o600,
    );
    if (kind === "mode") linkSync(publicPath, path);
    else await leaveSocketLink(join(parent, "other"), path);
    const before = lstatSync(path);
    await useRuntime(db, async ({ provisioning }) => {
      assert.deepEqual(
        await init(provisioning.path, { profile: "reused" }),
        initialized,
      );
      assert.notEqual(actualStage(db), first);
    });
    assert.equal(lstatSync(path).ino, before.ino);
    assert.equal(lstatSync(path).mode, before.mode);
  }

  const db = join(parent, "full");
  const candidates = stageCandidates(db);
  assert.equal(candidates.length, 16);
  for (const stage of candidates)
    writeFileSync(stage, "occupied", { flag: "wx" });
  await assert.rejects(
    useRuntime(db, async () => assert.fail("Occupied stages allowed startup")),
    (error: unknown) =>
      error instanceof Error &&
      error.message ===
        `Provisioning staging paths are occupied: ${candidates.join(", ")}`,
  );
  for (const stage of candidates)
    assert.equal(readFileSync(stage, "utf8"), "occupied");
}
