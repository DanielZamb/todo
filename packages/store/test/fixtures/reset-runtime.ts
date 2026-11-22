import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ProfileId } from "@todo/domain";
import { Effect } from "effect";
import {
  type Authority,
  createAuthority,
  initializeOwnerAndProfile,
  openStore,
  type ResetResult,
  resetOwnerPassphrase,
  type Store,
} from "../../src/index.ts";

// Resetting the Owner's passphrase, one case per argument, each on its own
// scratch database. Time moves only when the fixture moves it.
const [mode, directory] = process.argv.slice(2);
if (!mode || !directory)
  throw new Error("Expected a case and a scratch directory");
const database = join(directory, "todo.db");
const profile = ProfileId.make("work");
const first = "the first reset fixture passphrase";
const second = "a second reset passphrase";
const twelve = "abcdefghijkl";
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const start = Date.parse("2026-11-21T12:00:00.000Z");
let time = start;
const now = () => time;

type Fixture = { readonly store: Store; readonly authority: Authority };
function withStore<A>(
  body: (fixture: Fixture) => Promise<A>,
  setup: "owner" | "profile-only" = "owner",
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path: database, walByteLimit: 64 * 1024 * 1024 }),
        (store) =>
          Effect.promise(async () => {
            const initialized = await initializeOwnerAndProfile(
              store,
              setup === "owner" ? { profile, passphrase: first } : { profile },
              now,
            );
            if (initialized.kind !== "initialized")
              throw new Error("Expected a Profile");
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
async function session(fixture: Fixture) {
  const result = await fixture.authority.signIn(first);
  if (result.kind !== "issued") throw new Error("Expected a Session");
  return result.issued;
}
// An owner route answers with the credential's own refusal, or "allowed".
const owner = (fixture: Fixture, secret: string) => {
  const answer = fixture.authority.listTokens(secret);
  return answer.kind === "auth_refused" ? answer.detail : "allowed";
};
const bearer = (fixture: Fixture, secret: string) => {
  const answer = fixture.authority.authenticateProfile({
    credential: secret,
    profile,
  });
  return answer.kind === "auth_refused" ? answer.detail : "allowed";
};
const resetSaid = (result: ResetResult) =>
  result.kind === "reset" ? "reset" : result.code;

const select = (store: Store, sql: string, ...bindings: string[]) =>
  store.readCut((lease) => lease.all(sql, ...bindings)).value;
type Logged = Record<string, unknown> & {
  readonly event: Record<string, unknown>;
};
const logged = (
  store: Store,
  sql: string,
  ...bindings: string[]
): readonly Logged[] =>
  select(store, sql, ...bindings).map((row): Logged => {
    const { event, ...columns } = row as Record<string, unknown>;
    return { ...columns, event: JSON.parse(String(event)) };
  });
const resets = (store: Store) =>
  logged(
    store,
    `SELECT seq, actor, profile, event FROM op_log
      WHERE outcome = 'committed' AND json_extract(event, '$.kind') = 'AuthChanged'
        AND json_extract(event, '$.action') = 'resetPassphrase' ORDER BY seq`,
  );
const refusals = (store: Store) =>
  logged(
    store,
    `SELECT actor, profile, outcome, reason, event FROM op_log
      WHERE outcome = 'rejected' AND json_extract(event, '$.action') = 'resetPassphrase'
        AND json_extract(event, '$.detail') = 'invalid_request' ORDER BY seq`,
  ).map(({ event, ...columns }) => ({ ...columns, at: event.occurred_at }));
const ownerHash = (store: Store) =>
  String(
    (
      select(store, "SELECT passphrase_hash FROM owner")[0] as {
        readonly passphrase_hash: string;
      }
    ).passphrase_hash,
  );

// 1: a reset replaces the passphrase, revokes every Session that is not
// already revoked (an expired one too) and counts them, keeps the Tokens and
// writes one row, and the reply's position is that row's.
async function reset() {
  time = start - 8 * day;
  return withStore(async (fixture) => {
    const stale = await session(fixture);
    time = start;
    const one = await session(fixture);
    const two = await session(fixture);
    const out = await session(fixture);
    fixture.authority.signOut(out.credential);
    const issued = fixture.authority.issueToken(one.credential, {
      name: "agent",
      profile,
      scope: "read-write",
    });
    if (issued.kind !== "issued") throw new Error("Expected a Token");
    const token = issued.issued.credential;
    const probe = () => ({
      one: owner(fixture, one.credential),
      two: owner(fixture, two.credential),
      signedOut: owner(fixture, out.credential),
      stale: owner(fixture, stale.credential),
      token: bearer(fixture, token),
    });
    const before = probe();
    const hashBefore = ownerHash(fixture.store);
    time = start + hour;
    const result = await resetOwnerPassphrase(
      fixture.store,
      { passphrase: twelve },
      now,
    );
    if (result.kind !== "reset") throw new Error("Expected a reset");
    const after = {
      ...probe(),
      old: await attempt(fixture, first),
      new: await attempt(fixture, twelve),
    };
    const hashAfter = ownerHash(fixture.store);
    const rows = resets(fixture.store);
    const bytes = ["", "-wal", "-shm"]
      .filter((suffix) => existsSync(database + suffix))
      .map((suffix) => readFileSync(database + suffix));
    return {
      before,
      reply: {
        kind: result.kind,
        sessions_revoked: result.sessions_revoked,
        generation: result.operation_position.generation,
      },
      after,
      rows: rows.map(({ seq: _seq, event, ...row }) => ({
        ...row,
        credential_id: event.credential_id,
        at: event.occurred_at,
      })),
      positionIsRow: result.operation_position.seq === rows[0]?.seq,
      hash: {
        changed: hashAfter !== hashBefore,
        shape: /^\$argon2id\$v=19\$m=65536,t=3,p=\d+\$/.test(hashAfter),
        verifiesNew: await Bun.password.verify(twelve, hashAfter),
        verifiesOld: await Bun.password.verify(first, hashAfter),
      },
      leaks: bytes.some(
        (content) =>
          content.includes(Buffer.from(twelve)) ||
          content.includes(Buffer.from(first)),
      ),
    };
  });
}

// 2: a reset ends a sign-in lock, and the count starts again.
async function endsLock() {
  return withStore(async (fixture) => {
    for (let k = 0; k < 10; k++) await attempt(fixture, "a wrong passphrase");
    time = start + 1_000;
    const locked = await attempt(fixture, first);
    time = start + 2_000;
    const result = await resetOwnerPassphrase(
      fixture.store,
      { passphrase: second },
      now,
    );
    const afterWrong: string[] = [];
    for (let k = 0; k < 9; k++) afterWrong.push(await attempt(fixture, first));
    return {
      locked,
      reset: resetSaid(result),
      afterWrong,
      signedIn: await attempt(fixture, second),
    };
  });
}

// 3: a passphrase outside 12 to 1,024 characters is refused, with one rejected
// row, and nothing else changes.
async function refused() {
  return withStore(async (fixture) => {
    const one = await session(fixture);
    const hashBefore = ownerHash(fixture.store);
    const short = await resetOwnerPassphrase(
      fixture.store,
      { passphrase: "x".repeat(11) },
      now,
    );
    time = start + minute;
    const long = await resetOwnerPassphrase(
      fixture.store,
      { passphrase: "x".repeat(1_025) },
      now,
    );
    return {
      short: resetSaid(short),
      long: resetSaid(long),
      rows: refusals(fixture.store),
      hashUnchanged: ownerHash(fixture.store) === hashBefore,
      session: owner(fixture, one.credential),
      resetRows: resets(fixture.store).length,
      oldStillSignsIn: await attempt(fixture, first),
    };
  });
}

// 4: with no Owner there is nothing to reset: refused, one rejected row, no
// Owner made.
async function noOwner() {
  return withStore(async (fixture) => {
    const result = await resetOwnerPassphrase(
      fixture.store,
      { passphrase: twelve },
      now,
    );
    return {
      reply: resetSaid(result),
      rows: refusals(fixture.store),
      owners: select(fixture.store, "SELECT count(*) AS count FROM owner"),
      resetRows: resets(fixture.store).length,
    };
  }, "profile-only");
}

// 5: 12 and 1,024 characters are allowed, 1,025 is not.
async function limits() {
  return withStore(async (fixture) => {
    const shortest = await resetOwnerPassphrase(
      fixture.store,
      { passphrase: twelve },
      now,
    );
    const signedShortest = await attempt(fixture, twelve);
    const longestPassphrase = "y".repeat(1_024);
    const longest = await resetOwnerPassphrase(
      fixture.store,
      { passphrase: longestPassphrase },
      now,
    );
    const signedLongest = await attempt(fixture, longestPassphrase);
    const tooLong = await resetOwnerPassphrase(
      fixture.store,
      { passphrase: "z".repeat(1_025) },
      now,
    );
    return {
      shortest: resetSaid(shortest),
      signedShortest,
      longest: resetSaid(longest),
      signedLongest,
      tooLong: resetSaid(tooLong),
      stillLongest: await attempt(fixture, longestPassphrase),
    };
  });
}

// 6: a reset with no Session to revoke still replaces the passphrase and writes
// its row, and reports none revoked.
async function noSessions() {
  return withStore(async (fixture) => {
    const result = await resetOwnerPassphrase(
      fixture.store,
      { passphrase: twelve },
      now,
    );
    return {
      reply:
        result.kind === "reset"
          ? { kind: result.kind, sessions_revoked: result.sessions_revoked }
          : result,
      rows: resets(fixture.store).length,
      old: await attempt(fixture, first),
      signedIn: await attempt(fixture, twelve),
    };
  });
}

const cases = {
  reset,
  "ends-lock": endsLock,
  refused,
  "no-owner": noOwner,
  limits,
  "no-sessions": noSessions,
} as const;
const run = cases[mode as keyof typeof cases];
if (!run) throw new Error(`Unknown case ${mode}`);
console.log(JSON.stringify(await run()));
