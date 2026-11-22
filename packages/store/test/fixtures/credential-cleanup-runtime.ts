import { join } from "node:path";
import { Instant, ProfileId } from "@todo/domain";
import { Effect } from "effect";
import {
  createAuthority,
  initializeOwnerAndProfile,
  nextCredentialExpiry,
  openStore,
  pruneExpiredCredentials,
  type StorageObservation,
  type Store,
} from "../../src/index.ts";

const directory = process.argv[2];
if (!directory) throw new Error("Expected a scratch directory");
const path = join(directory, "todo.db");
const profile = ProfileId.make("work");
const passphrase = "one private cleanup fixture passphrase";

// Time moves only when the fixture moves it, so nothing here sleeps.
const start = Date.parse("2026-11-21T12:00:00.000Z");
const hour = 3_600_000;
const day = 24 * hour;
let time = start;
const now = () => time;
const iso = (at: number | null) =>
  at === null ? null : new Date(at).toISOString();

const writes: StorageObservation[] = [];

async function main(store: Store) {
  const sequence = () => store.readCut(() => null).marker.seq;
  const initialized = await initializeOwnerAndProfile(
    store,
    { profile, passphrase },
    now,
  );
  if (initialized.kind !== "initialized") throw new Error("Expected an Owner");
  const authority = createAuthority(store, { now });
  const signIn = async () => {
    const result = await authority.signIn(passphrase);
    if (result.kind !== "issued") throw new Error("Expected a Session");
    return result.issued;
  };
  const session = await signIn();
  const issue = (
    name: string,
    owner: string,
    expires_at: string | undefined,
  ) => {
    const result = authority.issueToken(owner, {
      name,
      profile: null,
      scope: "read-only",
      ...(expires_at === undefined
        ? {}
        : { expires_at: Instant.make(expires_at) }),
    });
    if (result.kind !== "issued") throw new Error(`Expected Token ${name}`);
    return result.issued.credential;
  };
  const stamp = (offset: number) => new Date(start + offset).toISOString();
  const short = issue("short", session.credential, stamp(hour));
  const revoked = issue("revoked", session.credential, stamp(hour));
  const second = issue("second", session.credential, stamp(2 * hour));
  const long = issue("long", session.credential, undefined);
  if (authority.revokeToken(session.credential, "revoked").kind !== "revoked")
    throw new Error("Expected a revoked Token");

  // How a bearer is answered now: the Token's own refusal, or "allowed".
  const bearer = (secret: string) => {
    const answer = authority.authenticateProfile({
      credential: secret,
      profile,
    });
    return answer.kind === "auth_refused" ? answer.detail : "allowed";
  };
  const owner = (secret: string) => {
    const answer = authority.listTokens(secret);
    return answer.kind === "auth_refused" ? answer.detail : "allowed";
  };
  // One pass: how many credentials it deleted, how many rows it appended and
  // how many Writer transactions it took.
  const pass = () => {
    const before = sequence();
    const begun = writes.length;
    const deleted = pruneExpiredCredentials(store, now);
    return {
      deleted,
      rows: sequence() - before,
      writers: writes.length - begun,
    };
  };

  const result: Record<string, unknown> = {};

  // 1: nothing is due, so a pass takes no Writer and writes nothing.
  time = start;
  result.empty = { ...pass(), next: iso(nextCredentialExpiry(store)) };

  // 2: one millisecond early the Tokens are still valid and nothing is deleted.
  time = start + hour - 1;
  result.early = { ...pass(), short: bearer(short) };

  // 3: at the expiry the Token answers `expired` and a revoked one `revoked`;
  // one pass deletes both and writes one row; afterwards neither exists.
  time = start + hour;
  const before = { short: bearer(short), revoked: bearer(revoked) };
  const boundary = pass();
  result.boundary = {
    before,
    ...boundary,
    after: {
      short: bearer(short),
      revoked: bearer(revoked),
      second: bearer(second),
      long: bearer(long),
      session: owner(session.credential),
    },
    next: iso(nextCredentialExpiry(store)),
  };
  result.again = pass();

  // 4: a Token expiring later goes in its own pass.
  time = start + 2 * hour;
  result.second = { ...pass(), after: bearer(second) };

  // 5: the Session is pruned like a Token, at its seventh day exactly.
  time = start + 7 * day - 1;
  const early = { ...pass(), session: owner(session.credential) };
  time = start + 7 * day;
  const expired = owner(session.credential);
  result.session = {
    early,
    before: expired,
    ...pass(),
    after: owner(session.credential),
    long: bearer(long),
    next: iso(nextCredentialExpiry(store)),
  };

  // 6: expiries are compared as times, not as text: ".5Z" sorts before "Z".
  const fresh = await signIn();
  const earlier = issue("earlier", fresh.credential, "2026-11-28T13:00:00Z");
  const later = issue("later", fresh.credential, "2026-11-28T13:00:00.5Z");
  const queued = iso(nextCredentialExpiry(store));
  time = Date.parse("2026-11-28T13:00:00.200Z");
  result.fractional = {
    queued,
    ...pass(),
    earlier: bearer(earlier),
    later: bearer(later),
    next: iso(nextCredentialExpiry(store)),
  };

  // The History holds exactly these rows for the scheduler, one per pass that
  // deleted something.
  result.rows = store
    .readCut((lease) =>
      lease.all(
        `SELECT seq, actor, profile, outcome, reason, event FROM op_log
          WHERE json_extract(event, '$.action') = 'cleanupExpired' ORDER BY seq`,
      ),
    )
    .value.map((row) => {
      const { event, ...columns } = row as { event: string };
      return { ...columns, event: JSON.parse(event) };
    });
  return result;
}

const result = await Effect.runPromise(
  Effect.scoped(
    Effect.flatMap(
      openStore({
        path,
        walByteLimit: 64 * 1024 * 1024,
        observe(sample) {
          if (sample.operation === "write" && sample.stage === "wal.begin")
            writes.push(sample);
        },
      }),
      (store) => Effect.promise(() => main(store)),
    ),
  ),
);
console.log(JSON.stringify(result));
