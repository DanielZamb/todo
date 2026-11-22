import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  encodeProvisioningFrame,
  type ProvisioningReply,
  type ProvisioningRequest,
} from "@todo/contract/provisioning";
import { ProfileId } from "@todo/domain";
import {
  type Authority,
  createAuthority,
  openStore,
  type Store,
} from "@todo/store";
import { Effect } from "effect";
import { openProvisioning } from "../../src/provisioning/runtime.ts";
import { exchange, provision } from "./discover-http.ts";

// A reset over the real provisioning socket and its frame codec, one case per
// argument, each on its own scratch database. Time moves only when the fixture
// moves it.
const [mode, directory] = process.argv.slice(2);
if (!mode || !directory)
  throw new Error("Expected a case and a scratch directory");
const database = join(directory, "todo.db");
const socket = `${database}.sock`;
const profile = ProfileId.make("work");
const first = "the first socket fixture passphrase";
const second = "a second socket passphrase";
const third = "a third socket passphrase";
const twelve = "abcdefghijkl";
const time = Date.parse("2026-11-21T12:00:00.000Z");
const now = () => time;

type Context = {
  readonly store: Store;
  readonly authority: Authority;
  readonly hook: { count: number };
};
// The server's provisioning listener on this store, with its after-initialized
// hook counted, for the length of the body.
function serving<A>(body: (context: Context) => Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({
          path: database,
          walByteLimit: 64 * 1024 * 1024,
        });
        const hook = { count: 0 };
        yield* openProvisioning(store, now, undefined, () => {
          hook.count++;
        });
        return yield* Effect.promise(() =>
          body({ store, authority: createAuthority(store, { now }), hook }),
        );
      }),
    ),
  );
}

const said = (reply: ProvisioningReply) =>
  reply.kind === "refused" ? `refused ${reply.code}` : reply.kind;
const reset = (passphrase: string) =>
  provision(socket, { kind: "reset-passphrase", passphrase });
// A frame the typed client could not send.
function raw(request: unknown) {
  const { socket: connection, response } = exchange(socket);
  const frame = encodeProvisioningFrame(request as ProvisioningRequest);
  connection.end(frame, () => frame.fill(0));
  return response;
}
const sign = async ({ authority }: Context, secret: string) => {
  const result = await authority.signIn(secret);
  return result.kind === "issued" ? "issued" : result.detail;
};
const owner = ({ authority }: Context, secret: string) => {
  const answer = authority.listTokens(secret);
  return answer.kind === "auth_refused" ? answer.detail : "allowed";
};
const select = (store: Store, sql: string) =>
  store.readCut((lease) => lease.all(sql)).value;
const ownerHash = (store: Store) =>
  String(
    (
      select(store, "SELECT passphrase_hash FROM owner")[0] as {
        readonly passphrase_hash: string;
      }
    ).passphrase_hash,
  );
const resetRows = (store: Store) =>
  select(
    store,
    `SELECT seq FROM op_log WHERE outcome = 'committed'
       AND json_extract(event, '$.action') = 'resetPassphrase' ORDER BY seq`,
  ).length;

// 1: a reset over the socket replies with the count and the position of its
// row, revokes the Sessions and keeps the Token, signs the new passphrase in and
// not the old, runs no after-initialized hook, and leaves no passphrase in the
// database files.
async function resetOverSocket() {
  return serving(async (context) => {
    const init = await provision(socket, {
      kind: "init",
      profile,
      passphrase: first,
    });
    const afterInit = context.hook.count;
    const one = await context.authority.signIn(first);
    const two = await context.authority.signIn(first);
    if (one.kind !== "issued" || two.kind !== "issued")
      throw new Error("Expected two Sessions");
    const issued = context.authority.issueToken(one.issued.credential, {
      name: "agent",
      profile,
      scope: "read-write",
    });
    if (issued.kind !== "issued") throw new Error("Expected a Token");
    const reply = await reset(second);
    if (reply.kind !== "passphrase_reset")
      throw new Error(`Expected a reset: ${said(reply)}`);
    const last = context.store.readCut(() => null).marker.seq;
    const files = ["", "-wal", "-shm"]
      .filter((suffix) => existsSync(database + suffix))
      .map((suffix) => readFileSync(database + suffix));
    return {
      init: said(init),
      reply: {
        kind: reply.kind,
        sessions_revoked: reply.sessions_revoked,
        generation: reply.operation_position?.generation,
      },
      positionIsLastRow: reply.operation_position?.seq === last,
      after: {
        one: owner(context, one.issued.credential),
        two: owner(context, two.issued.credential),
        token: (() => {
          const answer = context.authority.authenticateProfile({
            credential: issued.issued.credential,
            profile,
          });
          return answer.kind === "auth_refused" ? answer.detail : "allowed";
        })(),
        old: await sign(context, first),
        new: await sign(context, second),
      },
      hook: { afterInit, afterReset: context.hook.count },
      leaks: files.some(
        (content) =>
          content.includes(Buffer.from(first)) ||
          content.includes(Buffer.from(second)),
      ),
    };
  });
}

// 2: refusals over the socket: no Owner, a passphrase outside 12 to 1,024
// characters, and frames the strict decoder refuses; none changes anything.
async function refusals() {
  return serving(async (context) => {
    await provision(socket, { kind: "init", profile });
    const noOwner = said(await reset(twelve));
    await provision(socket, { kind: "init", profile, passphrase: first });
    const hashBefore = ownerHash(context.store);
    const result = {
      noOwner,
      tooShort: said(await reset("x".repeat(11))),
      tooLong: said(await reset("x".repeat(1_025))),
      excessProperty: said(
        await raw({ kind: "reset-passphrase", passphrase: twelve, extra: 1 }),
      ),
      missingPassphrase: said(await raw({ kind: "reset-passphrase" })),
      numberPassphrase: said(
        await raw({ kind: "reset-passphrase", passphrase: 12 }),
      ),
    };
    return {
      ...result,
      hashUnchanged: ownerHash(context.store) === hashBefore,
      resetRows: resetRows(context.store),
      oldStillSignsIn: await sign(context, first),
    };
  });
}

// 3: provisioning is one request at a time, a reset too: of two at once, one is
// applied and one is refused as busy.
async function busy() {
  return serving(async (context) => {
    await provision(socket, { kind: "init", profile, passphrase: first });
    const replies = await Promise.all([
      reset(second),
      // A second connection while the reset runs is answered `busy` as it is
      // accepted and closed, so it sends no frame (as the existing busy test).
      new Promise<ProvisioningReply>((resolve, reject) => {
        setTimeout(() => {
          const { socket: connection, response } = exchange(socket);
          connection.end();
          response.then(resolve, reject);
        }, 30);
      }),
    ]);
    const signedIn = [
      await sign(context, second),
      await sign(context, third),
    ].filter((answer) => answer === "issued").length;
    return { replies: replies.map(said).sort(), signedIn };
  });
}

const cases = { reset: resetOverSocket, refusals, busy } as const;
const run = cases[mode as keyof typeof cases];
if (!run) throw new Error(`Unknown case ${mode}`);
console.log(JSON.stringify(await run()));
