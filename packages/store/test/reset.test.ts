import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { hashOwnerPassphrase } from "../src/authority/owner-passphrase.ts";
import { resetOwnerPassphrase } from "../src/authority/reset.ts";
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

function setupResetStore() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE store_state (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      generation INTEGER NOT NULL DEFAULT 1,
      public_generation TEXT NOT NULL DEFAULT 'initial'
    ) STRICT;
    INSERT INTO store_state (singleton, generation, public_generation)
      VALUES (1, 1, 'initial');
    CREATE TABLE owner (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      passphrase_hash TEXT NOT NULL CHECK (passphrase_hash LIKE '$argon2id$%')
    ) STRICT;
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

  const store = {
    databasePath: ":memory:",
    engine,
    readCut(read: Parameters<Store["readCut"]>[0]) {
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
    return inTransaction(db, measurements, {
      mode: "write",
      body: (lease) => write(lease),
    });
  });

  const seedOwner = async (passphrase: string) => {
    const hash = await hashOwnerPassphrase(passphrase);
    db.query(
      "INSERT INTO owner (singleton, passphrase_hash) VALUES (1, ?)",
    ).run(hash);
    return hash;
  };

  const insertCredential = (input: {
    id: string;
    kind: "session" | "token";
    name?: string | null;
    expiresAt: string;
    revokedAt?: string | null;
  }) => {
    db.query(
      `INSERT INTO credentials (id, kind, secret_hash, name, profile, scope, created_at, expires_at, revoked_at)
       VALUES (?, ?, ?, ?, NULL, 'read-write', '2026-11-21T00:00:00.000Z', ?, ?)`,
    ).run(
      input.id,
      input.kind,
      digest(input.id),
      input.kind === "token" ? (input.name ?? input.id) : null,
      input.expiresAt,
      input.revokedAt ?? null,
    );
  };

  const ownerHash = () =>
    (
      db
        .query("SELECT passphrase_hash FROM owner WHERE singleton = 1")
        .get() as {
        passphrase_hash: string;
      } | null
    )?.passphrase_hash ?? null;

  const ownerCount = () =>
    Number(
      (
        db.query("SELECT count(*) AS count FROM owner").get() as {
          count: number;
        }
      ).count,
    );

  const credentials = () =>
    db
      .query("SELECT id, kind, revoked_at FROM credentials ORDER BY id")
      .all() as { id: string; kind: string; revoked_at: string | null }[];

  const opLog = () =>
    (
      db
        .query(
          "SELECT seq, actor, actor_kind, profile, outcome, reason, event FROM op_log ORDER BY seq",
        )
        .all() as {
        seq: number;
        actor: string;
        actor_kind: string;
        profile: string | null;
        outcome: string;
        reason: string | null;
        event: string;
      }[]
    ).map((row) => ({ ...row, event: JSON.parse(row.event) }));

  return {
    store,
    seedOwner,
    insertCredential,
    ownerHash,
    ownerCount,
    credentials,
    opLog,
    close: () => {
      writerHandlers.delete(store);
      db.close(true);
    },
  };
}

it("refuses passphrases outside 12..1024 chars with invalid_request audit rows and changes nothing", async () => {
  const ctx = setupResetStore();
  try {
    const initialHash = await ctx.seedOwner("initial-passphrase-12");
    ctx.insertCredential({
      id: "ses-live",
      kind: "session",
      expiresAt: "2026-11-28T12:00:00.000Z",
    });

    let time = Date.parse("2026-11-21T12:00:00.000Z");
    const now = () => time;

    expect(
      await resetOwnerPassphrase(
        ctx.store,
        { passphrase: "x".repeat(11) },
        now,
      ),
    ).toEqual({ kind: "refused", code: "invalid_passphrase" });
    // Repeated refusal inside the same minute is deduped by authRejected.
    time += 10_000;
    expect(
      await resetOwnerPassphrase(
        ctx.store,
        { passphrase: "y".repeat(11) },
        now,
      ),
    ).toEqual({ kind: "refused", code: "invalid_passphrase" });
    // Next minute writes a second rejected row.
    time += 60_000;
    expect(
      await resetOwnerPassphrase(
        ctx.store,
        { passphrase: "x".repeat(1_025) },
        now,
      ),
    ).toEqual({ kind: "refused", code: "invalid_passphrase" });

    expect(ctx.ownerHash()).toBe(initialHash);
    expect(ctx.credentials()).toEqual([
      { id: "ses-live", kind: "session", revoked_at: null },
    ]);
    expect(ctx.opLog()).toEqual([
      {
        seq: 1,
        actor: "anonymous",
        actor_kind: "anonymous",
        profile: null,
        outcome: "rejected",
        reason: "auth",
        event: {
          kind: "AuthAttemptRejected",
          entity_version: 1,
          action: "resetPassphrase",
          code: "auth",
          detail: "invalid_request",
          occurred_at: "2026-11-21T12:00:00.000Z",
        },
      },
      {
        seq: 2,
        actor: "anonymous",
        actor_kind: "anonymous",
        profile: null,
        outcome: "rejected",
        reason: "auth",
        event: {
          kind: "AuthAttemptRejected",
          entity_version: 1,
          action: "resetPassphrase",
          code: "auth",
          detail: "invalid_request",
          occurred_at: "2026-11-21T12:01:10.000Z",
        },
      },
    ]);
  } finally {
    ctx.close();
  }
});

it("refuses when no Owner exists, writes owner_missing reply and invalid_request audit row, and creates no Owner", async () => {
  const ctx = setupResetStore();
  try {
    const time = Date.parse("2026-11-21T12:00:00.000Z");
    expect(
      await resetOwnerPassphrase(
        ctx.store,
        { passphrase: "valid-passphrase-1234" },
        () => time,
      ),
    ).toEqual({ kind: "refused", code: "owner_missing" });
    expect(ctx.ownerCount()).toBe(0);
    expect(ctx.opLog()).toEqual([
      {
        seq: 1,
        actor: "anonymous",
        actor_kind: "anonymous",
        profile: null,
        outcome: "rejected",
        reason: "auth",
        event: {
          kind: "AuthAttemptRejected",
          entity_version: 1,
          action: "resetPassphrase",
          code: "auth",
          detail: "invalid_request",
          occurred_at: "2026-11-21T12:00:00.000Z",
        },
      },
    ]);
  } finally {
    ctx.close();
  }
});

it("replaces owner hash, revokes unrevoked Sessions only, keeps Tokens, and records one committed AuthChanged row", async () => {
  const ctx = setupResetStore();
  try {
    await ctx.seedOwner("first-owner-passphrase");
    ctx.insertCredential({
      id: "ses-live-1",
      kind: "session",
      expiresAt: "2026-11-28T12:00:00.000Z",
    });
    ctx.insertCredential({
      id: "ses-stale",
      kind: "session",
      expiresAt: "2026-11-20T12:00:00.000Z",
    });
    ctx.insertCredential({
      id: "ses-revoked",
      kind: "session",
      expiresAt: "2026-11-28T12:00:00.000Z",
      revokedAt: "2026-11-21T11:00:00.000Z",
    });
    ctx.insertCredential({
      id: "tok-live",
      kind: "token",
      name: "agent",
      expiresAt: "2027-02-19T12:00:00.000Z",
    });

    const at = Date.parse("2026-11-21T13:00:00.000Z");
    const minPassphrase = "abcdefghijkl";
    const result = await resetOwnerPassphrase(
      ctx.store,
      { passphrase: minPassphrase },
      () => at,
    );
    expect(result).toEqual({
      kind: "reset",
      sessions_revoked: 2,
      operation_position: { generation: "initial", seq: 1 },
    });

    const newHash = ctx.ownerHash() ?? "";
    expect(await Bun.password.verify(minPassphrase, newHash)).toBe(true);
    expect(await Bun.password.verify("first-owner-passphrase", newHash)).toBe(
      false,
    );
    expect(ctx.credentials()).toEqual([
      {
        id: "ses-live-1",
        kind: "session",
        revoked_at: "2026-11-21T13:00:00.000Z",
      },
      {
        id: "ses-revoked",
        kind: "session",
        revoked_at: "2026-11-21T11:00:00.000Z",
      },
      {
        id: "ses-stale",
        kind: "session",
        revoked_at: "2026-11-21T13:00:00.000Z",
      },
      { id: "tok-live", kind: "token", revoked_at: null },
    ]);
    expect(ctx.opLog()).toEqual([
      {
        seq: 1,
        actor: "owner",
        actor_kind: "owner",
        profile: null,
        outcome: "committed",
        reason: null,
        event: {
          kind: "AuthChanged",
          entity_version: 1,
          action: "resetPassphrase",
          credential_id: null,
          occurred_at: "2026-11-21T13:00:00.000Z",
        },
      },
    ]);
  } finally {
    ctx.close();
  }
});

it("accepts 1,024-char passphrase and succeeds with 0 Sessions while writing its AuthChanged row", async () => {
  const ctx = setupResetStore();
  try {
    await ctx.seedOwner("initial-passphrase-12");
    const maxPassphrase = "m".repeat(1_024);
    const at = Date.parse("2026-11-21T14:00:00.000Z");
    const result = await resetOwnerPassphrase(
      ctx.store,
      { passphrase: maxPassphrase },
      () => at,
    );
    expect(result).toEqual({
      kind: "reset",
      sessions_revoked: 0,
      operation_position: { generation: "initial", seq: 1 },
    });
    expect(
      await Bun.password.verify(maxPassphrase, ctx.ownerHash() ?? ""),
    ).toBe(true);
    expect(ctx.opLog()).toHaveLength(1);
  } finally {
    ctx.close();
  }
});
