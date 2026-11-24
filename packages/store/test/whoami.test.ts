import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import type { ProfileId } from "@todo/domain";
import { expect, it, vi } from "vitest";
import { createAuthority } from "../src/authority/authority.ts";
import type { AuthObservation } from "../src/authority/model.ts";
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
    attachmentFilesOf(store: Store) {
      return writerHandlers.has(store)
        ? ({} as ReturnType<typeof actual.attachmentFilesOf>)
        : actual.attachmentFilesOf(store);
    },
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

const digest = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

function setupWhoamiStore(initialTime: number) {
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
  db.query("INSERT INTO profiles (id) VALUES ('work')").run();

  const measurements = storageMeasurements(engine);
  const used: Array<[string, number]> = [];
  const observations: AuthObservation[] = [];
  let writersUsed = 0;
  let time = initialTime;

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
          credentialUsed: (id, at) => {
            used.push([id, at]);
          },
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

  const authority = createAuthority(store, {
    now: () => time,
    observe: (sample) => {
      observations.push(sample);
    },
  });

  const insertCredential = (input: {
    id: string;
    kind: "session" | "token";
    secret: string;
    name: string | null;
    profile: ProfileId | null;
    scope: "read-only" | "read-write";
    createdAt: string;
    expiresAt: string;
    revokedAt?: string | null;
  }) => {
    db.query(
      `INSERT INTO credentials (id, kind, secret_hash, name, profile, scope, created_at, expires_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.id,
      input.kind,
      digest(input.secret),
      input.name,
      input.profile,
      input.scope,
      input.createdAt,
      input.expiresAt,
      input.revokedAt ?? null,
    );
  };

  const rejections = () =>
    db
      .query(
        `SELECT actor, actor_kind, actor_label, profile, outcome, reason, event
         FROM op_log ORDER BY seq`,
      )
      .all() as Array<{
      actor: string;
      actor_kind: string;
      actor_label: string | null;
      profile: string | null;
      outcome: string;
      reason: string | null;
      event: string;
    }>;

  return {
    authority,
    used,
    observations,
    insertCredential,
    rejections,
    getWritersUsed: () => writersUsed,
    setTime: (next: number) => {
      time = next;
    },
    close: () => {
      writerHandlers.delete(store);
      db.close(true);
    },
  };
}

const created = "2026-11-24T00:00:00.000Z";
const later = "2026-11-25T00:00:00.000Z";
const secret = (prefix: "ses" | "tok", fill: string) =>
  `${prefix}_${fill.repeat(64)}`;

it("returns CredentialInfo and records credential use for Sessions, read-only scoped Tokens, and read-write unscoped Tokens", () => {
  const nowMs = Date.parse("2026-11-24T06:00:00.000Z");
  const ctx = setupWhoamiStore(nowMs);
  try {
    const sessionSecret = secret("ses", "a");
    const scopedReadSecret = secret("tok", "b");
    const rwUnscopedSecret = secret("tok", "c");

    ctx.insertCredential({
      id: "cred-session",
      kind: "session",
      secret: sessionSecret,
      name: null,
      profile: null,
      scope: "read-write",
      createdAt: created,
      expiresAt: later,
    });
    ctx.insertCredential({
      id: "cred-readonly",
      kind: "token",
      secret: scopedReadSecret,
      name: "readonly-work",
      profile: "work" as ProfileId,
      scope: "read-only",
      createdAt: created,
      expiresAt: later,
    });
    ctx.insertCredential({
      id: "cred-rw",
      kind: "token",
      secret: rwUnscopedSecret,
      name: "rw-all",
      profile: null,
      scope: "read-write",
      createdAt: created,
      expiresAt: later,
    });

    const sessionResult = ctx.authority.whoami(sessionSecret);
    expect(sessionResult).toEqual({
      kind: "credential",
      credential: {
        id: "cred-session",
        kind: "session",
        name: null,
        profile: null,
        scope: "read-write",
        created_at: created,
        expires_at: later,
        revoked_at: null,
      },
    });
    expect(
      "credential" in sessionResult &&
        "secret_hash" in sessionResult.credential,
    ).toBe(false);

    expect(ctx.authority.whoami(scopedReadSecret)).toEqual({
      kind: "credential",
      credential: {
        id: "cred-readonly",
        kind: "token",
        name: "readonly-work",
        profile: "work",
        scope: "read-only",
        created_at: created,
        expires_at: later,
        revoked_at: null,
      },
    });

    expect(ctx.authority.whoami(rwUnscopedSecret)).toEqual({
      kind: "credential",
      credential: {
        id: "cred-rw",
        kind: "token",
        name: "rw-all",
        profile: null,
        scope: "read-write",
        created_at: created,
        expires_at: later,
        revoked_at: null,
      },
    });

    expect(ctx.used).toEqual([
      ["cred-session", nowMs],
      ["cred-readonly", nowMs],
      ["cred-rw", nowMs],
    ]);
    expect(ctx.getWritersUsed()).toBe(0);
    expect(ctx.rejections()).toEqual([]);
    expect(ctx.observations.map((sample) => sample.outcome)).toEqual([
      "completed",
      "completed",
      "completed",
    ]);
  } finally {
    ctx.close();
  }
});

it("refuses revoked, expired, unknown, malformed, and prefix-mismatched credentials, skips noteCredentialUse, and audits action=authenticate profile=null with minute dedupe", () => {
  const baseMs = Date.parse("2026-11-24T06:00:10.000Z");
  const ctx = setupWhoamiStore(baseMs);
  try {
    const revokedSecret = secret("tok", "d");
    const exactExpiry = "2026-11-24T06:00:10.000Z";
    const expiredSecret = secret("ses", "e");
    const sessionRowTokPrefixSecret = secret("ses", "f");

    ctx.insertCredential({
      id: "cred-revoked",
      kind: "token",
      secret: revokedSecret,
      name: "revoked-tok",
      profile: "work" as ProfileId,
      scope: "read-only",
      createdAt: created,
      expiresAt: later,
      revokedAt: "2026-11-24T05:00:00.000Z",
    });
    ctx.insertCredential({
      id: "cred-expired",
      kind: "session",
      secret: expiredSecret,
      name: null,
      profile: null,
      scope: "read-write",
      createdAt: created,
      expiresAt: exactExpiry,
    });
    ctx.insertCredential({
      id: "cred-mismatch",
      kind: "session",
      secret: `tok_${sessionRowTokPrefixSecret.slice(4)}`,
      name: null,
      profile: null,
      scope: "read-write",
      createdAt: created,
      expiresAt: later,
    });

    expect(ctx.authority.whoami(revokedSecret)).toEqual({
      kind: "auth_refused",
      detail: "revoked",
    });
    expect(ctx.authority.whoami(expiredSecret)).toEqual({
      kind: "auth_refused",
      detail: "expired",
    });
    expect(ctx.authority.whoami(secret("tok", "9"))).toEqual({
      kind: "auth_refused",
      detail: "invalid_credential",
    });
    expect(ctx.authority.whoami("not-a-valid-secret")).toEqual({
      kind: "auth_refused",
      detail: "invalid_credential",
    });
    expect(
      ctx.authority.whoami(`tok_${sessionRowTokPrefixSecret.slice(4)}`),
    ).toEqual({
      kind: "auth_refused",
      detail: "invalid_credential",
    });

    expect(ctx.used).toEqual([]);
    expect(
      ctx.observations.every((sample) => sample.outcome === "refused"),
    ).toBe(true);

    const rowsAfterFirstMinute = ctx.rejections();
    expect(rowsAfterFirstMinute).toHaveLength(3);
    expect(
      rowsAfterFirstMinute.map((row) => ({
        actor: row.actor,
        actor_kind: row.actor_kind,
        actor_label: row.actor_label,
        profile: row.profile,
        outcome: row.outcome,
        reason: row.reason,
        event: JSON.parse(row.event),
      })),
    ).toEqual([
      {
        actor: "cred-revoked",
        actor_kind: "token",
        actor_label: "revoked-tok",
        profile: null,
        outcome: "rejected",
        reason: "auth",
        event: {
          kind: "AuthAttemptRejected",
          entity_version: 1,
          action: "authenticate",
          code: "auth",
          detail: "revoked",
          occurred_at: "2026-11-24T06:00:10.000Z",
        },
      },
      {
        actor: "cred-expired",
        actor_kind: "session",
        actor_label: null,
        profile: null,
        outcome: "rejected",
        reason: "auth",
        event: {
          kind: "AuthAttemptRejected",
          entity_version: 1,
          action: "authenticate",
          code: "auth",
          detail: "expired",
          occurred_at: "2026-11-24T06:00:10.000Z",
        },
      },
      {
        actor: "anonymous",
        actor_kind: "anonymous",
        actor_label: null,
        profile: null,
        outcome: "rejected",
        reason: "auth",
        event: {
          kind: "AuthAttemptRejected",
          entity_version: 1,
          action: "authenticate",
          code: "auth",
          detail: "invalid_credential",
          occurred_at: "2026-11-24T06:00:10.000Z",
        },
      },
    ]);

    // Repeating inside the same UTC minute deduplicates and opens no Writer.
    const writersBeforeRepeat = ctx.getWritersUsed();
    ctx.setTime(Date.parse("2026-11-24T06:00:59.000Z"));
    expect(ctx.authority.whoami(revokedSecret)).toEqual({
      kind: "auth_refused",
      detail: "revoked",
    });
    expect(ctx.getWritersUsed()).toBe(writersBeforeRepeat);
    expect(ctx.rejections()).toHaveLength(3);

    // Advancing into the next UTC minute appends a fresh row.
    ctx.setTime(Date.parse("2026-11-24T06:01:00.000Z"));
    expect(ctx.authority.whoami(revokedSecret)).toEqual({
      kind: "auth_refused",
      detail: "revoked",
    });
    expect(ctx.getWritersUsed()).toBe(writersBeforeRepeat + 1);
    expect(ctx.rejections()).toHaveLength(4);
  } finally {
    ctx.close();
  }
});
