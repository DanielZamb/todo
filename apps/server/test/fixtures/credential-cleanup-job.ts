import { join } from "node:path";
import { Instant, ProfileId } from "@todo/domain";
import type { SpanSample } from "@todo/profiler";
import {
  createAuthority,
  initializeOwnerAndProfile,
  openStore,
  type Store,
} from "@todo/store";
import { Effect } from "effect";
import { credentialCleanup } from "../../src/credential-cleanup.ts";
import type { JobClock } from "../../src/job.ts";
import { controlDatabase } from "./authority-provisioning.ts";

const directory = process.argv[2];
if (!directory) throw new Error("Expected a scratch directory");
const database = join(directory, "todo.db");
const profile = ProfileId.make("work");
const passphrase = "one private cleanup job passphrase";

// Time moves only when the fixture moves it, so nothing here sleeps. `slept`
// lists the wait of every sleep the job started, in order.
const start = Date.parse("2026-11-21T12:00:00.000Z");
const day = 86_400_000;
let time = start;
const slept: number[] = [];
const sleepers: { at: number; wake: () => void; active: boolean }[] = [];
let activeSleepers = 0;
const clock: JobClock = {
  now: () => time,
  sleep: (ms) =>
    Effect.callback<void>((resume) => {
      slept.push(ms);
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
  await new Promise((resolve) => setTimeout(resolve, 150));
}

const samples: SpanSample[] = [];
const observe = (sample: SpanSample) => samples.push(sample);
const outcomes = () =>
  samples.map(({ stage, outcome, metadata }) => ({ stage, outcome, metadata }));

function use<A>(body: (store: Store) => Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path: database, walByteLimit: 64 * 1024 * 1024 }),
        (store) => Effect.promise(() => body(store)),
      ),
    ),
  );
}

const authorityOf = (
  store: Store,
  onCredentialIssued?: (expiresAtMs: number) => void,
) =>
  createAuthority(store, {
    now: () => time,
    ...(onCredentialIssued ? { onCredentialIssued } : {}),
  });
const bearer = (store: Store, secret: string) => {
  const answer = authorityOf(store).authenticateProfile({
    credential: secret,
    profile,
  });
  return answer.kind === "auth_refused" ? answer.detail : "allowed";
};
const rows = (store: Store) =>
  store.readCut((lease) =>
    lease.all(
      `SELECT count(*) AS count FROM op_log
        WHERE json_extract(event, '$.action') = 'cleanupExpired'`,
    ),
  ).value;
const expiring = (offset: number) =>
  Instant.make(new Date(start + offset).toISOString());

const result: Record<string, unknown> = {};
const secrets: Record<string, string> = {};

// 1: a store with no credentials parks (`null`) and records nothing.
await use(async (store) => {
  const cleanup = credentialCleanup(store, observe, clock);
  result.beforeInit = { delay: cleanup.tick(), outcomes: outcomes().length };
});

// 2: the job sleeps until the exact next expiry with zero intermediate polls,
// ignores non-sooner tokens, and wakes immediately when a sooner credential is issued.
await use(async (store) => {
  const initialized = await initializeOwnerAndProfile(
    store,
    { profile, passphrase },
    () => time,
  );
  if (initialized.kind !== "initialized") throw new Error("Expected an Owner");
  const cleanup = credentialCleanup(store, observe, clock);
  const authority = authorityOf(store, cleanup.wake);
  const signedIn = await authority.signIn(passphrase);
  if (signedIn.kind !== "issued") throw new Error("Expected a Session");
  secrets.session = signedIn.issued.credential;
  const issue = (name: string, offset: number) => {
    const issued = authority.issueToken(secrets.session ?? "", {
      name,
      profile: null,
      scope: "read-only",
      expires_at: expiring(offset),
    });
    if (issued.kind !== "issued") throw new Error(`Expected Token ${name}`);
    return issued.issued.credential;
  };
  const first = issue("first", 2_500);
  const delay = cleanup.tick();
  const fiber = Effect.runFork(cleanup.follow(delay));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const timeline: unknown[] = [];
  const note = (extra: Record<string, unknown>) =>
    timeline.push({
      at: time - start,
      sleeps: slept.length,
      active: activeSleepers,
      wait: slept.at(-1),
      outcomes: outcomes().length,
      ...extra,
    });
  note({ first: bearer(store, first) });
  await advance(2_499);
  note({ first: bearer(store, first) });
  await advance(1);
  note({ first: bearer(store, first) });
  // Issued at 2.6 s while the job sleeps until the 7 d Session:
  // a 90 d Token is NOT sooner (does not wake), while a 2.9 s Token wakes and prunes at 2.9 s.
  await advance(100);
  const far = issue("far", 90 * day);
  await new Promise((resolve) => setTimeout(resolve, 25));
  const sleepsAfterFar = slept.length;
  const mid = issue("mid", 2_900);
  await new Promise((resolve) => setTimeout(resolve, 25));
  await advance(299);
  note({ mid: bearer(store, mid), sleepsAfterFar });
  await advance(1);
  note({ mid: bearer(store, mid), far: bearer(store, far) });
  result.firstDelay = delay;
  result.timeline = timeline;
  secrets.far = far;
  secrets.late = issue("late", 4_000);
  fiber.interruptUnsafe();
});

// 3: a pass that fails is recorded as failed, deletes nothing, writes no row
// and is tried again a second later.
time = start + 5_000;
controlDatabase(database, (sqlite) =>
  sqlite.exec(`
    CREATE TRIGGER deny_cleanup BEFORE INSERT ON op_log
    WHEN json_extract(NEW.event, '$.action') = 'cleanupExpired'
    BEGIN SELECT RAISE(ABORT, 'fixture transaction failure'); END;
  `),
);
await use(async (store) => {
  const cleanup = credentialCleanup(store, observe, clock);
  result.failed = {
    delay: cleanup.tick(),
    late: bearer(store, secrets.late ?? ""),
    rows: rows(store),
    outcomes: outcomes().slice(-1),
  };
});

// 3b: a fault that does not go away fails every pass, a second apart, and is
// recorded once a minute: at the first pass, at exactly sixty seconds and at a
// hundred and twenty. It has its own observer, so the timelines around it are
// as they were.
const persistent: SpanSample[] = [];
await use(async (store) => {
  const cleanup = credentialCleanup(
    store,
    (sample) => persistent.push(sample),
    clock,
  );
  const recordedAt: number[] = [];
  const delays = new Set<number | null>();
  let seen = 0;
  for (let pass = 0; pass <= 120; pass++) {
    time = start + 5_000 + pass * 1_000;
    delays.add(cleanup.tick());
    if (persistent.length > seen) {
      recordedAt.push(pass);
      seen = persistent.length;
    }
  }
  result.persistent = {
    passes: 121,
    delays: [...delays],
    recordedAt,
    spans: persistent.map(({ stage, outcome, metadata }) => ({
      stage,
      outcome,
      metadata,
    })),
  };
});

// 4: a restarted job prunes what expired while it was down, a Session and
// 90 d Token too, in one pass with one row, then parks (`delay: null`).
controlDatabase(database, (sqlite) =>
  sqlite.exec("DROP TRIGGER deny_cleanup;"),
);
time = start + 91 * day;
await use(async (store) => {
  const cleanup = credentialCleanup(store, observe, clock);
  const delay = cleanup.tick();
  result.restarted = {
    delay,
    late: bearer(store, secrets.late ?? ""),
    session: bearer(store, secrets.session ?? ""),
    far: bearer(store, secrets.far ?? ""),
    rows: rows(store),
    outcomes: outcomes().slice(-1),
  };
});

result.outcomes = outcomes();
console.log(JSON.stringify(result));
