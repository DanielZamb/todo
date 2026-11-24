import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { expect, it } from "@effect/vitest";
import { resolveAuthority } from "../src/authority/resolve.ts";
import { storageMeasurements } from "../src/sqlite/measurements.ts";
import {
  inTransaction,
  type ReadLease,
  type WriteLease,
} from "../src/sqlite/transactions.ts";

// The Store hands one listener to every lease; the one place that asks whether a
// credential may act (`resolveAuthority`) tells it, once, on an allowed answer.
const engine = {
  version: "3.54.1",
  sourceId:
    "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
};

it("hands the listener to the read lease and to the write lease, and to neither when there is none", () => {
  const listener = () => undefined;
  const db = new Database(":memory:");
  try {
    const measurements = storageMeasurements(engine);
    let read: ReadLease | undefined;
    let write: WriteLease | undefined;
    inTransaction(db, measurements, {
      mode: "read",
      credentialUsed: listener,
      body(lease) {
        read = lease;
        return 1;
      },
    });
    inTransaction(db, measurements, {
      mode: "write",
      credentialUsed: listener,
      body(lease) {
        write = lease;
        return 1;
      },
    });
    expect(read?.credentialUsed).toBe(listener);
    expect(write?.credentialUsed).toBe(listener);
    let plain: ReadLease | undefined;
    inTransaction(db, measurements, {
      mode: "read",
      body(lease) {
        plain = lease;
        return 1;
      },
    });
    expect(plain && "credentialUsed" in plain).toBe(false);
  } finally {
    db.close();
  }
});

const secret = (prefix: "ses" | "tok") => `${prefix}_${"a".repeat(64)}`;
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
type Row = {
  id: string;
  kind: "session" | "token";
  name: string | null;
  profile: null;
  scope: "read-only" | "read-write";
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
};
const row = (patch: Partial<Row> = {}): Row => ({
  id: "cred-1",
  kind: "session",
  name: null,
  profile: null,
  scope: "read-write",
  created_at: "2026-11-01T00:00:00.000Z",
  expires_at: "2026-11-28T00:00:00.000Z",
  revoked_at: null,
  ...patch,
});
// A lease that answers the one credential lookup with the row it is given.
function lease(
  stored: Row | null,
  credentialUsed?: (id: string, time: number) => void,
) {
  return {
    all(sql: string, ...bindings: unknown[]) {
      if (!/FROM credentials WHERE secret_hash/.test(sql))
        throw new Error(`unexpected statement: ${sql}`);
      const expected = digest(secret(stored?.kind === "token" ? "tok" : "ses"));
      return stored && bindings[0] === expected ? [stored] : [];
    },
    measureRead: <A>(_phase: unknown, run: () => A) => run(),
    ...(credentialUsed && { credentialUsed }),
  } as unknown as ReadLease;
}
const now = Date.parse("2026-11-21T13:00:00.000Z");
const ask = (
  stored: Row | null,
  listener?: (id: string, time: number) => void,
  access: "owner" | "discovery" = "owner",
) => {
  const secretValue = secret(stored?.kind === "token" ? "tok" : "ses");
  return resolveAuthority(
    lease(stored, listener),
    { kind: "secret", secret: secretValue },
    { kind: access },
    now,
  );
};

it("tells the listener once, with the credential's id and the time, when a credential is allowed", () => {
  const told: [string, number][] = [];
  const result = ask(row(), (id, time) => told.push([id, time]));
  expect(result.kind).toBe("allowed");
  expect(told).toEqual([["cred-1", now]]);
});

it("never tells it of a refusal: revoked, expired at exactly now, not an owner, unknown", () => {
  const told: string[] = [];
  const listener = (id: string) => told.push(id);
  expect(
    ask(row({ revoked_at: "2026-11-20T00:00:00.000Z" }), listener).kind,
  ).toBe("denied");
  expect(
    ask(row({ expires_at: "2026-11-21T13:00:00.000Z" }), listener).kind,
  ).toBe("denied");
  expect(
    ask(row({ kind: "token", name: "t", scope: "read-only" }), listener).kind,
  ).toBe("denied");
  expect(ask(null, listener).kind).toBe("denied");
  expect(told).toEqual([]);
});

it("is not changed by a listener that throws, or by there being none", () => {
  const throwing = () => {
    throw new Error("the server's map is gone");
  };
  expect(ask(row(), throwing).kind).toBe("allowed");
  expect(ask(row()).kind).toBe("allowed");
});
