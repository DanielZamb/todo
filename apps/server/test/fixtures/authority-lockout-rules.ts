import { join } from "node:path";
import { Instant, ProfileId, TaskId } from "@todo/domain";
import {
  type Authority,
  createAuthority,
  initializeOwnerAndProfile,
  openStore,
  type Store,
} from "@todo/store";
import { Effect } from "effect";
import { controlDatabase } from "./authority-provisioning.ts";

// Candidate 15's sign-in lockout, Token issue rules, refusal order and Session
// rows, one case per argument, each on its own scratch database. Time moves only
// when the fixture moves it, so nothing here sleeps.
const [mode, directory] = process.argv.slice(2);
if (!mode || !directory)
  throw new Error("Expected a case and a scratch directory");
const database = join(directory, "todo.db");
const profile = ProfileId.make("work");
const other = ProfileId.make("other");
const passphrase = "one private lockout fixture passphrase";
const wrong = "a wrong lockout fixture passphrase";
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const start = Date.parse("2026-11-21T12:00:00.000Z");
let time = start;
// The next readings of the clock, for a call that reads it more than once: the
// last one repeats.
let script: number[] = [];
const now = () =>
  script.length > 1 ? (script.shift() ?? time) : (script[0] ?? time);
const iso = (at: number) => new Date(at).toISOString();

type Fixture = { readonly store: Store; readonly authority: Authority };
function withStore<A>(
  body: (fixture: Fixture) => Promise<A>,
  setup: "owner" | "profile-only" | "none" = "owner",
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path: database, walByteLimit: 64 * 1024 * 1024 }),
        (store) =>
          Effect.promise(async () => {
            if (setup !== "none") {
              const initialized = await initializeOwnerAndProfile(
                store,
                setup === "owner" ? { profile, passphrase } : { profile },
                now,
              );
              if (initialized.kind !== "initialized")
                throw new Error("Expected a Profile");
            }
            return body({ store, authority: createAuthority(store, { now }) });
          }),
      ),
    ),
  );
}

type Said = Awaited<ReturnType<Authority["signIn"]>>;
const said = (result: Said) =>
  result.kind === "issued"
    ? "issued"
    : "lockedUntil" in result
      ? `${result.detail} until ${result.lockedUntil}`
      : result.detail;
const attempt = async (fixture: Fixture, secret: string) =>
  said(await fixture.authority.signIn(secret));
async function attempts(fixture: Fixture, count: number, secret: string) {
  const out: string[] = [];
  for (let index = 0; index < count; index++)
    out.push(await attempt(fixture, secret));
  return out;
}
async function session(fixture: Fixture) {
  const result = await fixture.authority.signIn(passphrase);
  if (result.kind !== "issued") throw new Error("Expected a Session");
  return result.issued;
}
// An owner route answers with the credential's own refusal, or "allowed".
const owner = (fixture: Fixture, secret: string) => {
  const answer = fixture.authority.listTokens(secret);
  return answer.kind === "auth_refused" ? answer.detail : "allowed";
};

const select = (store: Store, sql: string, ...bindings: string[]) =>
  store.readCut((lease) => lease.all(sql, ...bindings)).value;
// The Operation log rows of one auth action, with the event's own stamp.
const logged = (store: Store, sql: string, ...bindings: string[]) =>
  select(store, sql, ...bindings).map((row) => {
    const { event, ...columns } = row as { readonly event: string };
    return { ...columns, event: JSON.parse(event) };
  });
const rejections = (store: Store, action: string, detail: string) =>
  logged(
    store,
    `SELECT actor, profile, outcome, reason, event FROM op_log
      WHERE outcome = 'rejected' AND json_extract(event, '$.action') = ?
        AND json_extract(event, '$.detail') = ? ORDER BY seq`,
    action,
    detail,
  ).map(({ event, ...columns }) => ({ ...columns, at: event.occurred_at }));
const changes = (store: Store, action: string) =>
  logged(
    store,
    `SELECT actor, profile, event FROM op_log
      WHERE outcome = 'committed' AND json_extract(event, '$.kind') = 'AuthChanged'
        AND json_extract(event, '$.action') = ? ORDER BY seq`,
    action,
  ).map(({ event, ...columns }) => ({
    ...columns,
    credential_id: event.credential_id,
    at: event.occurred_at,
  }));

// 1: four sign-ins in flight at most; the fifth is refused as busy, its row is
// written once a minute, and the four are answered.
async function busy() {
  return withStore(async (fixture) => {
    const round = async () => {
      const flights = [0, 1, 2, 3].map(() =>
        fixture.authority.signIn(passphrase),
      );
      const fifth = await fixture.authority.signIn(passphrase);
      return {
        fifth: said(fifth),
        flights: (await Promise.all(flights)).map(said),
      };
    };
    const first = await round();
    const sameMinute = await round();
    time = start + minute;
    const nextMinute = await round();
    return {
      first,
      sameMinute,
      nextMinute,
      rows: rejections(fixture.store, "signIn", "sign_in_busy"),
      sessions: changes(fixture.store, "signIn").length,
    };
  });
}

// 2: ten wrong passphrases in a row lock sign-in until an hour after the tenth;
// the hour's end, to the millisecond, opens it and the next ten lock it again.
async function reopens() {
  return withStore(async (fixture) => {
    const first: string[] = [];
    for (let k = 0; k < 10; k++) {
      time = start + k * 10_000;
      first.push(await attempt(fixture, wrong));
    }
    time = start + 100_000;
    const lockedAfter = await attempt(fixture, passphrase);
    const firstEnd = start + 90_000 + hour;
    time = firstEnd - 1;
    const oneMillisecondEarly = await attempt(fixture, passphrase);
    const second: string[] = [];
    for (let k = 0; k < 10; k++) {
      time = firstEnd + k * 1_000;
      second.push(await attempt(fixture, wrong));
    }
    time = firstEnd + 9_500;
    const lockedAgain = await attempt(fixture, passphrase);
    time = firstEnd + 9_000 + hour;
    const reopened = await attempt(fixture, passphrase);
    return {
      first,
      lockedAfter,
      oneMillisecondEarly,
      second,
      lockedAgain,
      reopened,
    };
  });
}

// 3: a correct sign-in ends the run, so nine wrong ones twice are never ten.
async function successEndsRun() {
  return withStore(async (fixture) => {
    const before = await attempts(fixture, 9, wrong);
    const signedIn = await attempt(fixture, passphrase);
    const after = await attempts(fixture, 9, wrong);
    const signedInAgain = await attempt(fixture, passphrase);
    return {
      before,
      signedIn,
      after,
      signedInAgain,
      failures: rejections(fixture.store, "signIn", "invalid_passphrase")
        .length,
      signIns: changes(fixture.store, "signIn").length,
    };
  });
}

// 4: attempts with no Owner count toward the lock, and setting the Owner up
// ends the run.
async function noOwner() {
  return withStore(async (fixture) => {
    const failed = await attempts(fixture, 10, wrong);
    time = start + 1_000;
    const locked = await attempt(fixture, passphrase);
    time = start + 2_000;
    const setup = await initializeOwnerAndProfile(
      fixture.store,
      { profile, passphrase },
      now,
    );
    time = start + 3_000;
    const after = await attempt(fixture, passphrase);
    return {
      failed,
      locked,
      setup: setup.kind,
      after,
      setups: changes(fixture.store, "setupOwner").length,
    };
  }, "profile-only");
}

// 5: a locked attempt writes one `sign_in_locked` row a minute, with the call's
// own time.
async function lockedRows() {
  return withStore(async (fixture) => {
    await attempts(fixture, 10, wrong);
    time = start + 10_000;
    const first = await attempt(fixture, passphrase);
    time = start + 20_000;
    const sameMinute = await attempt(fixture, passphrase);
    time = start + 90_000;
    const nextMinute = await attempt(fixture, passphrase);
    return {
      first,
      sameMinute,
      nextMinute,
      rows: rejections(fixture.store, "signIn", "sign_in_locked"),
    };
  });
}

// 5b: a locked attempt's row is stamped when it is written, after the wait for
// the queue, so one that begins just before a minute ends and is written just
// after it opens that minute's row, and the next attempt in that minute does not.
async function lockedMinuteEdge() {
  return withStore(async (fixture) => {
    await attempts(fixture, 10, wrong);
    time = start + 10_000;
    const first = await attempt(fixture, passphrase);
    script = [start + 59_900, start + 60_100];
    const edge = await attempt(fixture, passphrase);
    script = [];
    time = start + 90_000;
    const later = await attempt(fixture, passphrase);
    return {
      first,
      edge,
      later,
      rows: rejections(fixture.store, "signIn", "sign_in_locked"),
    };
  });
}

// 6: an empty or over-long passphrase is refused as an invalid request, one
// row a minute, and never counts toward the lock; 1,024 characters is allowed.
async function lengths() {
  return withStore(async (fixture) => {
    const empty = await attempt(fixture, "");
    const long = await attempt(fixture, "x".repeat(1_025));
    time = start + minute;
    const longLater = await attempt(fixture, "x".repeat(1_025));
    const longest = await attempt(fixture, "x".repeat(1_024));
    for (let k = 2; k < 12; k++) {
      time = start + k * minute;
      await attempt(fixture, "");
    }
    time = start + 12 * minute;
    const afterTen = await attempt(fixture, passphrase);
    return {
      empty,
      long,
      longLater,
      longest,
      afterTen,
      rows: rejections(fixture.store, "signIn", "invalid_request").map(
        ({ at }) => at,
      ),
    };
  });
}

// 7: only a refusal with no Profile joins a run: ten stored with a Profile do
// not lock sign-in.
async function profileRow() {
  await withStore(async () => undefined);
  controlDatabase(database, (sqlite) => {
    for (let k = 0; k < 10; k++)
      sqlite
        .query(
          `INSERT INTO op_log(actor, profile, entity_version, event, outcome, reason)
           VALUES ('anonymous', 'work', 1, ?, 'rejected', 'auth')`,
        )
        .run(
          JSON.stringify({
            kind: "AuthAttemptRejected",
            entity_version: 1,
            action: "signIn",
            code: "auth",
            detail: "invalid_passphrase",
            occurred_at: iso(start),
          }),
        );
  });
  return withStore(
    async (fixture) => ({
      stored: rejections(fixture.store, "signIn", "invalid_passphrase").length,
      after: await attempt(fixture, passphrase),
    }),
    "none",
  );
}

// 8: a Token's expiry must be later than now; each refusal is `invalid_request`
// with its own row a minute; the success row names the Profile and credential.
async function tokenIssue() {
  return withStore(async (fixture) => {
    const issued = await session(fixture);
    const ids: string[] = [];
    const issue = (
      name: string,
      expires?: number,
      scoped: typeof profile | null = null,
    ) => {
      const result = fixture.authority.issueToken(issued.credential, {
        name,
        profile: scoped,
        scope: "read-only",
        ...(expires === undefined
          ? {}
          : { expires_at: Instant.make(iso(expires)) }),
      });
      if (result.kind === "issued") ids.push(result.issued.id);
      return result.kind === "issued" ? "issued" : result.detail;
    };
    const first = issue("first");
    const atNow = issue("late", start);
    const past = issue("late", start - 1);
    time = start + minute;
    const unknownProfile = issue(
      "late",
      start + hour,
      ProfileId.make("absent"),
    );
    time = start + 2 * minute;
    const duplicate = issue("first", start + hour);
    time = start + 3 * minute;
    const empty = issue("", start + hour);
    time = start + 4 * minute;
    const long = issue("n".repeat(201), start + hour);
    time = start + 5 * minute;
    const ahead = issue("ahead", time + 1, profile);
    return {
      session: issued.id,
      ids,
      results: {
        first,
        atNow,
        past,
        unknownProfile,
        duplicate,
        empty,
        long,
        ahead,
      },
      refusals: rejections(fixture.store, "issueToken", "invalid_request"),
      issues: changes(fixture.store, "issueToken"),
    };
  });
}

// 9: a credential is refused for the first reason in this order: unknown,
// revoked, expired, owner route, Profile, write scope.
async function checkOrder() {
  return withStore(async (fixture) => {
    await initializeOwnerAndProfile(fixture.store, { profile: other }, now);
    const issued = await session(fixture);
    const token = (
      name: string,
      scope: "read-only" | "read-write",
      expires: number,
    ) => {
      const result = fixture.authority.issueToken(issued.credential, {
        name,
        profile,
        scope,
        expires_at: Instant.make(iso(expires)),
      });
      if (result.kind !== "issued") throw new Error(`Expected Token ${name}`);
      return result.issued.credential;
    };
    const revokedThenExpired = token(
      "revoked",
      "read-write",
      start + 30 * minute,
    );
    const expiredReadOnly = token("expired", "read-only", start + 30 * minute);
    const readOnly = token("read-only", "read-only", start + hour);
    const readWrite = token("read-write", "read-write", start + hour);
    time = start + 10 * minute;
    fixture.authority.revokeToken(issued.credential, "revoked");
    time = start + 40 * minute;
    const write = async (credential: string, target: typeof profile) => {
      const result = await fixture.authority.append({
        credential,
        profile: target,
        generation: fixture.store.readCut(() => null).marker.generation,
        occurredAt: Instant.make(iso(time)),
        command: {
          kind: "CreateTask",
          id: TaskId.make("probe"),
          title: "probe",
        },
      });
      return result.kind === "auth_refused" ? result.detail : result.kind;
    };
    return {
      revokedAndExpired: await write(revokedThenExpired, profile),
      expiredBeforeProfile: await write(expiredReadOnly, other),
      expiredOnOwnerRoute: owner(fixture, expiredReadOnly),
      profileBeforeWriteScope: await write(readOnly, other),
      writeScope: await write(readOnly, profile),
      tokenOnOwnerRoute: owner(fixture, readWrite),
      unknown: owner(fixture, `tok_${"0".repeat(64)}`),
      malformed: owner(fixture, "not a credential"),
    };
  });
}

// 10: a Session is a row of its own kind, valid for exactly seven days from its
// sign-in, never renewed by use and independent of another; its sign-in row
// names the Owner and the Session.
async function sessionRows() {
  return withStore(async (fixture) => {
    time = start + 5_000;
    const first = await session(fixture);
    time = start + 5_000 + day;
    const second = await session(fixture);
    time = start + 5_000 + 6 * day;
    const firstAtDaySix = owner(fixture, first.credential);
    time = start + 5_000 + 7 * day;
    return {
      ids: [first.id, second.id],
      issued: [first.expires_at, second.expires_at],
      firstAtDaySix,
      firstAtDaySeven: owner(fixture, first.credential),
      secondAtDaySeven: owner(fixture, second.credential),
      rows: select(
        fixture.store,
        `SELECT id, kind, name, profile, scope, created_at, expires_at, revoked_at
           FROM credentials WHERE kind = 'session' ORDER BY created_at`,
      ),
      signIns: changes(fixture.store, "signIn"),
    };
  });
}

const cases = {
  busy,
  reopens,
  "success-ends-run": successEndsRun,
  "no-owner": noOwner,
  "locked-rows": lockedRows,
  "locked-minute-edge": lockedMinuteEdge,
  lengths,
  "profile-row": profileRow,
  "token-issue": tokenIssue,
  "check-order": checkOrder,
  "session-rows": sessionRows,
} as const;
const run = cases[mode as keyof typeof cases];
if (!run) throw new Error(`Unknown case ${mode}`);
console.log(JSON.stringify(await run()));
