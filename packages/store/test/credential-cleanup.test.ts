import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  nextCredentialExpiry,
  pruneExpiredCredentials,
  runCredentialCleanup,
} from "../src/authority/cleanup.ts";
import { storageMeasurements } from "../src/sqlite/measurements.ts";
import type { Store } from "../src/sqlite/store.ts";
import {
  inTransaction,
  type SyncBody,
  type WriteLease,
} from "../src/sqlite/transactions.ts";

const { writerHandlers } = vi.hoisted(() => ({
  writerHandlers: new WeakMap<
    Store,
    <A>(write: SyncBody<WriteLease, A>) => A
  >(),
}));

vi.mock("../src/sqlite/store.ts", async () => {
  const actual = await vi.importActual<typeof import("../src/sqlite/store.ts")>(
    "../src/sqlite/store.ts",
  );
  return {
    ...actual,
    withWriter<A>(store: Store, write: SyncBody<WriteLease, A>): A {
      const handler = writerHandlers.get(store);
      return handler ? handler(write) : actual.withWriter(store, write);
    },
  };
});

const engine = {
  version: "3.54.1",
  sourceId:
    "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
};

const digest = (label: string) =>
  createHash("sha256").update(label).digest("hex");

function setupCleanupStore() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE profiles (id TEXT PRIMARY KEY NOT NULL) STRICT;
    CREATE TABLE op_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT NOT NULL,
      actor_kind TEXT NOT NULL DEFAULT 'unknown',
      actor_label TEXT,
      profile TEXT REFERENCES profiles(id),
      entity_version INTEGER NOT NULL,
      event TEXT NOT NULL CHECK (json_valid(event)),
      from_version INTEGER,
      to_version INTEGER,
      outcome TEXT NOT NULL CHECK (outcome IN ('committed', 'rejected')),
      reason TEXT
    ) STRICT;
    CREATE TABLE credentials (
      id TEXT PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('session', 'token')),
      secret_hash TEXT NOT NULL UNIQUE,
      name TEXT UNIQUE,
      profile TEXT REFERENCES profiles(id),
      scope TEXT NOT NULL CHECK (scope IN ('read-only', 'read-write')),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    ) STRICT;
  `);
  const measurements = storageMeasurements(engine);
  let writersUsed = 0;
  let readCuts = 0;

  const store = {
    databasePath: ":memory:",
    engine,
    readCut(read: Parameters<Store["readCut"]>[0]) {
      readCuts++;
      const seq = Number(
        (
          db.query("SELECT coalesce(max(seq), 0) AS seq FROM op_log").get() as {
            seq: number;
          }
        ).seq,
      );
      return {
        value: inTransaction(db, measurements, {
          mode: "read",
          body: (lease) => read(lease),
        }),
        marker: { generation: 1, seq },
      };
    },
  } as unknown as Store;

  writerHandlers.set(store, <A>(write: SyncBody<WriteLease, A>): A => {
    writersUsed++;
    return inTransaction(db, measurements, {
      mode: "write",
      body: (lease) => write(lease),
    });
  });

  const insertToken = (input: {
    id: string;
    name: string;
    expiresAt: string;
    revokedAt?: string | null;
  }) => {
    db.query(
      `INSERT INTO credentials (id, kind, secret_hash, name, profile, scope, created_at, expires_at, revoked_at)
       VALUES (?, 'token', ?, ?, NULL, 'read-only', '2026-11-21T00:00:00.000Z', ?, ?)`,
    ).run(
      input.id,
      digest(input.id),
      input.name,
      input.expiresAt,
      input.revokedAt ?? null,
    );
  };

  const countCredentials = () =>
    Number(
      (
        db.query("SELECT count(*) AS count FROM credentials").get() as {
          count: number;
        }
      ).count,
    );

  const countOpLog = () =>
    Number(
      (
        db.query("SELECT count(*) AS count FROM op_log").get() as {
          count: number;
        }
      ).count,
    );

  return {
    db,
    store,
    insertToken,
    countCredentials,
    countOpLog,
    getReadCuts: () => readCuts,
    getWritersUsed: () => writersUsed,
    close: () => {
      writerHandlers.delete(store);
      db.close(true);
    },
  };
}

it("prunes a credential directly at exact expires_at without consulting resolveAuthority", () => {
  const ctx = setupCleanupStore();
  try {
    const exactExpiryIso = "2026-11-21T13:00:00.000Z";
    const exactExpiryMs = Date.parse(exactExpiryIso);
    ctx.insertToken({
      id: "cred-exact",
      name: "exact",
      expiresAt: exactExpiryIso,
    });
    ctx.insertToken({
      id: "cred-later",
      name: "later",
      expiresAt: "2026-11-21T14:00:00.000Z",
    });

    // One millisecond before expiry: no prune, no Writer transaction, no op_log row.
    expect(pruneExpiredCredentials(ctx.store, () => exactExpiryMs - 1)).toBe(0);
    expect(ctx.getWritersUsed()).toBe(0);
    expect(ctx.countCredentials()).toBe(2);
    expect(ctx.countOpLog()).toBe(0);

    // At exact expiry: cleanup itself deletes the boundary credential.
    expect(pruneExpiredCredentials(ctx.store, () => exactExpiryMs)).toBe(1);
    expect(ctx.getWritersUsed()).toBe(1);
    expect(ctx.countCredentials()).toBe(1);
    expect(ctx.countOpLog()).toBe(1);

    // Second pass at the exact same instant does not enter a Writer transaction.
    expect(pruneExpiredCredentials(ctx.store, () => exactExpiryMs)).toBe(0);
    expect(ctx.getWritersUsed()).toBe(1);
    expect(ctx.countOpLog()).toBe(1);
    expect(nextCredentialExpiry(ctx.store)).toBe(
      Date.parse("2026-11-21T14:00:00.000Z"),
    );
  } finally {
    ctx.close();
  }
});

it("respects fractional millisecond expiries and deletes revoked expired credentials directly", () => {
  const ctx = setupCleanupStore();
  try {
    const fractionalIso = "2026-11-21T13:00:00.500Z";
    const fractionalMs = Date.parse(fractionalIso);
    ctx.insertToken({
      id: "cred-fractional",
      name: "fractional",
      expiresAt: fractionalIso,
      revokedAt: "2026-11-21T12:30:00.000Z",
    });

    expect(nextCredentialExpiry(ctx.store)).toBe(fractionalMs);
    expect(pruneExpiredCredentials(ctx.store, () => fractionalMs - 1)).toBe(0);
    expect(ctx.getWritersUsed()).toBe(0);

    expect(pruneExpiredCredentials(ctx.store, () => fractionalMs)).toBe(1);
    expect(ctx.getWritersUsed()).toBe(1);
    expect(ctx.countCredentials()).toBe(0);
    expect(ctx.countOpLog()).toBe(1);
    expect(nextCredentialExpiry(ctx.store)).toBeNull();
  } finally {
    ctx.close();
  }
});

it("runCredentialCleanup checks and computes nextExpiry in a single readCut across empty, idle, due, and fractional passes", () => {
  const ctx = setupCleanupStore();
  try {
    const baseMs = Date.parse("2026-11-21T12:00:00.000Z");
    const t1 = "2026-11-21T13:00:00.000Z";
    const t1Ms = Date.parse(t1);
    const t2 = "2026-11-21T14:00:00.000Z";
    const t2Ms = Date.parse(t2);
    const fracWhole = "2026-11-21T15:00:00Z";
    const fracHalf = "2026-11-21T15:00:00.5Z";

    // Empty store: 1 readCut, 0 writers, nextExpiry null.
    expect(runCredentialCleanup(ctx.store, () => baseMs)).toEqual({
      deleted: 0,
      nextExpiry: null,
    });
    expect(ctx.getReadCuts()).toBe(1);
    expect(ctx.getWritersUsed()).toBe(0);

    // Non-due populated store: 1 readCut returns earliest expiry without entering Writer.
    ctx.insertToken({ id: "cred-1", name: "t1", expiresAt: t1 });
    ctx.insertToken({
      id: "cred-1-rev",
      name: "t1-rev",
      expiresAt: t1,
      revokedAt: "2026-11-21T11:00:00.000Z",
    });
    ctx.insertToken({ id: "cred-2", name: "t2", expiresAt: t2 });
    expect(runCredentialCleanup(ctx.store, () => t1Ms - 1)).toEqual({
      deleted: 0,
      nextExpiry: t1Ms,
    });
    expect(ctx.getReadCuts()).toBe(2);
    expect(ctx.getWritersUsed()).toBe(0);

    // Due pass: prunes both expired rows in 1 Writer pass and returns t2Ms without a second readCut.
    expect(runCredentialCleanup(ctx.store, () => t1Ms)).toEqual({
      deleted: 2,
      nextExpiry: t2Ms,
    });
    expect(ctx.getReadCuts()).toBe(3);
    expect(ctx.getWritersUsed()).toBe(1);
    expect(ctx.countCredentials()).toBe(1);
    expect(ctx.countOpLog()).toBe(1);

    // Pruning the final credential returns nextExpiry: null.
    expect(runCredentialCleanup(ctx.store, () => t2Ms)).toEqual({
      deleted: 1,
      nextExpiry: null,
    });
    expect(ctx.getReadCuts()).toBe(4);
    expect(ctx.getWritersUsed()).toBe(2);
    expect(ctx.countCredentials()).toBe(0);
    expect(ctx.countOpLog()).toBe(2);

    // Fractional-second Instant ordering: ".5Z" sorts before "Z" as text, but expires later.
    ctx.insertToken({ id: "cred-whole", name: "whole", expiresAt: fracWhole });
    ctx.insertToken({ id: "cred-half", name: "half", expiresAt: fracHalf });
    expect(
      runCredentialCleanup(ctx.store, () =>
        Date.parse("2026-11-21T15:00:00.200Z"),
      ),
    ).toEqual({
      deleted: 1,
      nextExpiry: Date.parse(fracHalf),
    });
    expect(ctx.countCredentials()).toBe(1);
    expect(ctx.countOpLog()).toBe(3);
  } finally {
    ctx.close();
  }
});
