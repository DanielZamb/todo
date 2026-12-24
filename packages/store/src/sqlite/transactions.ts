import type { Database, SQLQueryBindings } from "bun:sqlite";
import type { StageTiming } from "@todo/profiler";
import type { ReadPhase, StorageMeasurements } from "./measurements.ts";

export interface ReadLease {
  all(sql: string, ...bindings: SQLQueryBindings[]): readonly unknown[];
  measureRead<A>(phase: ReadPhase, run: () => A): A;
  /** Records a phase that was timed elsewhere, such as a sum of many steps. */
  recordRead(phase: ReadPhase, timing: StageTiming): void;
  /**
   * The Store's listener for a credential that has just authenticated, handed
   * to every lease the Store makes (`StoreOptions.credentialUsed`). Absent when
   * the Store has none. It runs inside the lease, so it must be synchronous and
   * cheap; the one caller contains what it throws.
   */
  readonly credentialUsed?: (id: string, time: number) => void;
}

export interface WriteLease extends ReadLease {
  run(
    sql: string,
    ...bindings: SQLQueryBindings[]
  ): {
    readonly changes: number;
    readonly lastInsertRowid: number | bigint;
  };
}

export type SyncBody<Args, A> = (
  lease: Args,
) => A & (A extends PromiseLike<unknown> ? never : unknown);

export function requireSynchronous<A>(value: A): A {
  if (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    "then" in value &&
    typeof value.then === "function"
  ) {
    if (value instanceof Promise) void value.catch(() => undefined);
    throw new Error("SQLite lease callback must be synchronous");
  }
  return value;
}

export type CredentialUsed = (id: string, time: number) => void;

export function inTransaction<A>(
  db: Database,
  measurements: StorageMeasurements,
  request:
    | {
        readonly mode: "read";
        readonly body: (lease: ReadLease) => A;
        readonly credentialUsed?: CredentialUsed;
      }
    | {
        readonly mode: "write";
        readonly body: (lease: WriteLease) => A;
        readonly credentialUsed?: CredentialUsed;
      },
): A {
  const { mode } = request;
  const phase = <Result>(
    stage: "wal.begin" | "wal.body" | "wal.commit" | "wal.rollback",
    run: () => Result,
  ) => measurements.phase(mode, stage, run);
  let active = false;
  function statement(sql: string, allowed: RegExp) {
    if (!active || !db.inTransaction) throw new Error("SQLite lease has ended");
    if (!allowed.test(sql))
      throw new Error("Statement is outside the SQLite lease contract");
    return db.prepare(sql);
  }
  const read: ReadLease = Object.freeze({
    ...(request.credentialUsed && { credentialUsed: request.credentialUsed }),
    measureRead<A>(phase: ReadPhase, run: () => A) {
      if (!active || !db.inTransaction)
        throw new Error("SQLite lease has ended");
      return measurements.readPhase(phase, run);
    },
    recordRead(phase: ReadPhase, timing: StageTiming) {
      if (!active || !db.inTransaction)
        throw new Error("SQLite lease has ended");
      measurements.record("read", { ...phase, ...timing });
    },
    all(sql: string, ...bindings: SQLQueryBindings[]) {
      const query = statement(sql, /^\s*SELECT\b/i);
      try {
        return query.all(...bindings);
      } finally {
        query.finalize();
      }
    },
  });
  const write: WriteLease = Object.freeze({
    ...read,
    run(sql: string, ...bindings: SQLQueryBindings[]) {
      if (mode !== "write") throw new Error("SQLite reader cannot write");
      const query = statement(sql, /^\s*(INSERT|UPDATE|DELETE)\b/i);
      try {
        return query.run(...bindings);
      } finally {
        query.finalize();
      }
    },
  });

  phase("wal.begin", () =>
    db.exec(mode === "write" ? "BEGIN IMMEDIATE" : "BEGIN DEFERRED"),
  );
  active = true;
  try {
    const result = phase("wal.body", () =>
      requireSynchronous(
        request.mode === "read" ? request.body(read) : request.body(write),
      ),
    );
    active = false;
    phase("wal.commit", () => db.exec("COMMIT"));
    return result;
  } catch (error) {
    active = false;
    if (db.inTransaction) {
      try {
        phase("wal.rollback", () => db.exec("ROLLBACK"));
      } catch (rollback) {
        throw new AggregateError(
          [error, rollback],
          "SQLite transaction and rollback failed",
        );
      }
    }
    throw error;
  }
}
