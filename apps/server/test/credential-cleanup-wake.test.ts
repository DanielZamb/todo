import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Instant, ProfileId } from "@todo/domain";
import type { SpanSample } from "@todo/profiler";
import {
  createAuthority,
  initializeOwnerAndProfile,
  type Store,
} from "@todo/store";
import { Effect } from "effect";
import { vi } from "vitest";
import { storageMeasurements } from "../../../packages/store/src/sqlite/measurements.ts";
import {
  inTransaction,
  type SyncBody,
  type WriteLease,
} from "../../../packages/store/src/sqlite/transactions.ts";
import { credentialCleanup } from "../src/credential-cleanup.ts";
import type { JobClock } from "../src/job.ts";

const { writerHandlers } = vi.hoisted(() => ({
  writerHandlers: new WeakMap<
    Store,
    <A>(write: SyncBody<WriteLease, A>) => A
  >(),
}));

vi.mock("../../../packages/store/src/sqlite/store.ts", async () => {
  const actual = await vi.importActual<
    typeof import("../../../packages/store/src/sqlite/store.ts")
  >("../../../packages/store/src/sqlite/store.ts");
  return {
    ...actual,
    withWriter<A>(store: Store, write: SyncBody<WriteLease, A>): A {
      const handler = writerHandlers.get(store);
      return handler ? handler(write) : actual.withWriter(store, write);
    },
    attachmentFilesOf(store: Store) {
      return writerHandlers.has(store)
        ? ({} as ReturnType<typeof actual.attachmentFilesOf>)
        : actual.attachmentFilesOf(store);
    },
  };
});

const engine = {
  version: "3.54.1",
  sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
};
const profile = ProfileId.make("work");
const passphrase = "wake-on-issue-test-passphrase";
const day = 86_400_000;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setupWakeStore(initialTime = Date.parse("2026-11-21T12:00:00.000Z")) {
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
      passphrase_hash TEXT NOT NULL
    ) STRICT;
    CREATE TABLE profiles (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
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
  let time = initialTime;
  let readCuts = 0;
  let writersUsed = 0;
  const sleepers: { at: number; active: boolean; wake: () => void }[] = [];
  let activeSleepers = 0;
  let cancelledSleepers = 0;
  const samples: SpanSample[] = [];

  const store = {
    databasePath: ":memory:",
    engine,
    journalPending: () => false,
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

  const clock: JobClock = {
    now: () => time,
    sleep: (ms) =>
      Effect.callback<void>((resume) => {
        const entry = {
          at: time + ms,
          active: true,
          wake: () => {
            if (!entry.active) return;
            entry.active = false;
            activeSleepers--;
            resume(Effect.void);
          },
        };
        sleepers.push(entry);
        activeSleepers++;
        return Effect.sync(() => {
          if (!entry.active) return;
          entry.active = false;
          activeSleepers--;
          cancelledSleepers++;
          const index = sleepers.indexOf(entry);
          if (index >= 0) sleepers.splice(index, 1);
        });
      }),
  };

  async function advance(ms: number) {
    time += ms;
    for (const sleeper of sleepers.splice(0)) {
      if (sleeper.at <= time) sleeper.wake();
      else sleepers.push(sleeper);
    }
    await flush();
  }

  const cleanupRows = () =>
    db
      .query(
        `SELECT actor, profile, outcome, event FROM op_log
         WHERE json_extract(event, '$.action') = 'cleanupExpired'
         ORDER BY seq`,
      )
      .all() as {
      actor: string;
      profile: string | null;
      outcome: string;
      event: string;
    }[];

  const credentialCount = () =>
    Number(
      (
        db.query("SELECT count(*) AS count FROM credentials").get() as {
          count: number;
        }
      ).count,
    );

  return {
    db,
    store,
    clock,
    samples,
    now: () => time,
    advance,
    getReadCuts: () => readCuts,
    getWritersUsed: () => writersUsed,
    getActiveSleepers: () => activeSleepers,
    getCancelledSleepers: () => cancelledSleepers,
    cleanupRows,
    credentialCount,
    close: () => {
      writerHandlers.delete(store);
      db.close(true);
    },
  };
}

it("parks when empty, wakes on sign-in, ignores non-sooner 90d tokens, wakes on sooner short tokens, and prunes promptly", async () => {
  const ctx = setupWakeStore();
  try {
    const start = ctx.now();
    const initialized = await initializeOwnerAndProfile(
      ctx.store,
      { profile, passphrase },
      ctx.now,
    );
    expect(initialized.kind).toBe("initialized");

    const cleanup = credentialCleanup(
      ctx.store,
      (sample) => ctx.samples.push(sample),
      ctx.clock,
    );
    const wakeResults: { at: number; woke: boolean }[] = [];
    const authority = createAuthority(ctx.store, {
      now: ctx.now,
      onCredentialIssued: (at) => {
        wakeResults.push({ at, woke: cleanup.wake(at) });
      },
    });
    const authAnswer = (secret: string) => {
      const res = authority.authenticateProfile({
        credential: secret,
        profile,
      });
      return res.kind === "auth_refused" ? res.detail : "allowed";
    };

    // 1. Empty credentials table: parks (`null`), 0 timers, 0 idle reads across 5s.
    const initialDelay = cleanup.tick();
    expect(initialDelay).toBeNull();
    expect(cleanup.nextWakeAt()).toBeNull();
    const fiber = Effect.runFork(cleanup.follow(initialDelay));
    await flush();
    expect(ctx.getActiveSleepers()).toBe(0);
    const readsAfterBoot = ctx.getReadCuts();

    await ctx.advance(5_000);
    expect(ctx.getReadCuts()).toBe(readsAfterBoot);
    expect(ctx.samples).toEqual([]);

    // 2. Owner signs in (7d Session): wakes parked job, reads once, schedules 7d sleep.
    const signedIn = await authority.signIn(passphrase);
    expect(signedIn.kind).toBe("issued");
    if (signedIn.kind !== "issued") throw new Error("Expected session");
    const sessionSecret = signedIn.issued.credential;
    const sessionExpiryMs = Date.parse(signedIn.issued.expires_at);
    expect(sessionExpiryMs).toBe(start + 5_000 + 7 * day);
    expect(wakeResults).toEqual([{ at: sessionExpiryMs, woke: true }]);

    await flush();
    // 1 readCut for signInFor's pre-verify lockout/hash read + 1 readCut for woken cleanup.
    expect(ctx.getReadCuts()).toBe(readsAfterBoot + 2);
    expect(ctx.getActiveSleepers()).toBe(1);
    expect(ctx.getCancelledSleepers()).toBe(0);
    expect(cleanup.nextWakeAt()).toBe(sessionExpiryMs);

    // 3. Non-sooner 90d Access Token: does NOT wake, 0 extra reads, 0 cancelled sleepers.
    const readsBeforeFar = ctx.getReadCuts();
    const farIssued = authority.issueToken(sessionSecret, {
      name: "far-90d",
      profile: null,
      scope: "read-only",
    });
    expect(farIssued.kind).toBe("issued");
    if (farIssued.kind !== "issued") throw new Error("Expected far token");
    const farSecret = farIssued.issued.credential;
    const farExpiryMs = Date.parse(farIssued.issued.expires_at);
    expect(wakeResults.at(-1)).toEqual({ at: farExpiryMs, woke: false });

    await ctx.advance(1_000);
    expect(ctx.getReadCuts()).toBe(readsBeforeFar);
    expect(ctx.getCancelledSleepers()).toBe(0);
    expect(cleanup.nextWakeAt()).toBe(sessionExpiryMs);

    // 4. Sooner short-lived Token (+300 ms): wakes immediately, cancels 7d sleep, reads once.
    const shortExpiryMs = ctx.now() + 300;
    const shortIssued = authority.issueToken(sessionSecret, {
      name: "short-300ms",
      profile: null,
      scope: "read-only",
      expires_at: Instant.make(new Date(shortExpiryMs).toISOString()),
    });
    expect(shortIssued.kind).toBe("issued");
    if (shortIssued.kind !== "issued") throw new Error("Expected short token");
    const shortSecret = shortIssued.issued.credential;
    expect(wakeResults.at(-1)).toEqual({ at: shortExpiryMs, woke: true });

    await flush();
    expect(ctx.getReadCuts()).toBe(readsBeforeFar + 1);
    expect(ctx.getCancelledSleepers()).toBe(1);
    expect(ctx.getActiveSleepers()).toBe(1);
    expect(cleanup.nextWakeAt()).toBe(shortExpiryMs);

    // 5. 299 ms later: still valid, zero completed Spans yet.
    await ctx.advance(299);
    expect(authAnswer(shortSecret)).toBe("allowed");
    expect(ctx.samples).toEqual([]);

    // 6. Exact expiry (+1 ms): prunes short token promptly, records 1 AuthChanged row,
    // emits 1 completed Span, keeps session & far token, restores nextWakeAt to 7d session.
    await ctx.advance(1);
    expect(authAnswer(shortSecret)).toBe("invalid_credential");
    expect(authAnswer(sessionSecret)).toBe("allowed");
    expect(authAnswer(farSecret)).toBe("allowed");
    expect(cleanup.nextWakeAt()).toBe(sessionExpiryMs);
    expect(ctx.samples).toHaveLength(1);
    expect(ctx.samples[0]).toMatchObject({
      stage: "job",
      outcome: "completed",
      metadata: { operation: "credentials" },
    });
    expect(ctx.cleanupRows()).toHaveLength(1);
    expect(ctx.cleanupRows()[0]).toMatchObject({
      actor: "scheduler",
      profile: null,
      outcome: "committed",
    });

    fiber.interruptUnsafe();
  } finally {
    ctx.close();
  }
});

it("contains errors from onCredentialIssued and never fires on refused writes or rolled-back transactions", async () => {
  const ctx = setupWakeStore();
  try {
    const initialized = await initializeOwnerAndProfile(
      ctx.store,
      { profile, passphrase },
      ctx.now,
    );
    expect(initialized.kind).toBe("initialized");

    let throwsInListener = true;
    const observed: number[] = [];
    const authority = createAuthority(ctx.store, {
      now: ctx.now,
      onCredentialIssued: (at) => {
        observed.push(at);
        if (throwsInListener) throw new Error("listener exploded");
      },
    });

    // Throwing listener never fails signIn and still persists session.
    const signedIn = await authority.signIn(passphrase);
    expect(signedIn.kind).toBe("issued");
    if (signedIn.kind !== "issued") throw new Error("Expected session");
    expect(observed).toHaveLength(1);
    expect(ctx.credentialCount()).toBe(1);

    // Throwing listener never fails issueToken and still persists token.
    const token = authority.issueToken(signedIn.issued.credential, {
      name: "still-persists",
      profile: null,
      scope: "read-only",
    });
    expect(token.kind).toBe("issued");
    expect(observed).toHaveLength(2);
    expect(ctx.credentialCount()).toBe(2);

    // Refusals and non-issuance mutations never fire onCredentialIssued.
    throwsInListener = false;
    expect((await authority.signIn("wrong-passphrase")).kind).toBe(
      "auth_refused",
    );
    expect(
      authority.issueToken(signedIn.issued.credential, {
        name: "still-persists",
        profile: null,
        scope: "read-only",
      }).kind,
    ).toBe("auth_refused");
    expect(
      authority.issueToken(signedIn.issued.credential, {
        name: "already-expired",
        profile: null,
        scope: "read-only",
        expires_at: Instant.make(new Date(ctx.now()).toISOString()),
      }).kind,
    ).toBe("auth_refused");
    if (token.kind === "issued") {
      expect(
        authority.issueToken(token.issued.credential, {
          name: "non-owner",
          profile: null,
          scope: "read-only",
        }).kind,
      ).toBe("auth_refused");
    }
    expect(
      authority.revokeToken(signedIn.issued.credential, "still-persists").kind,
    ).toBe("revoked");
    expect(observed).toHaveLength(2);

    // Rolled-back transaction after insertCredential never invokes onCredentialIssued.
    ctx.db.exec(`
      CREATE TRIGGER abort_issue_commit BEFORE INSERT ON op_log
      WHEN json_extract(NEW.event, '$.kind') = 'AuthChanged'
        AND json_extract(NEW.event, '$.action') IN ('signIn', 'issueToken')
      BEGIN SELECT RAISE(ABORT, 'simulated commit failure'); END;
    `);
    await expect(authority.signIn(passphrase)).rejects.toThrow(
      /simulated commit failure/,
    );
    expect(() =>
      authority.issueToken(signedIn.issued.credential, {
        name: "rolled-back",
        profile: null,
        scope: "read-only",
      }),
    ).toThrow(/simulated commit failure/);
    expect(observed).toHaveLength(2);
    expect(ctx.credentialCount()).toBe(2);

    // signOut does not issue a credential.
    expect(authority.signOut(signedIn.issued.credential).kind).toBe(
      "signed_out",
    );
    expect(observed).toHaveLength(2);
  } finally {
    ctx.close();
  }
});

it("wires cleanup.wake into createAuthority onCredentialIssued in server lifetime.ts", () => {
  const lifetime = readFileSync(
    join(import.meta.dirname, "..", "src", "lifetime.ts"),
    "utf8",
  );
  expect(lifetime).toMatch(
    /const cleanup = credentialCleanup\(store, spans\.observe\);/,
  );
  expect(lifetime).toMatch(
    /Effect\.forkScoped\(cleanup\.follow\(cleanup\.tick\(\)\)\)/,
  );
  expect(lifetime).toMatch(
    /createAuthority\(store,\s*\{[\s\S]*?onCredentialIssued:\s*cleanup\.wake/,
  );
});
