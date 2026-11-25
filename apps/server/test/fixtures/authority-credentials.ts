import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CredentialInfo, TokenOptions } from "@todo/contract";
import { Instant, ProfileId, TaskId, Version } from "@todo/domain";
import {
  CredentialInfo as DomainCredentialInfo,
  TokenOptions as DomainTokenOptions,
} from "@todo/domain/credentials";
import { OpLogEntry } from "@todo/domain/history";
import { decodeSpanSample, type SpanSample } from "@todo/profiler";
import { Effect, Schema } from "effect";
import { initializeEngine } from "../../src/initialize-engine.ts";
import { initializeRecording } from "../../src/recording.ts";
import {
  clientFor,
  exitAuth,
  post,
  response,
  useAuthHttp,
} from "./authority-http.ts";
import { useRuntime } from "./authority-provisioning.ts";
import { controlDatabase } from "./control-database.ts";

declare const TODO_BUILD_ID: string;

const profileId = Schema.decodeUnknownSync(ProfileId);
const time = Schema.decodeUnknownSync(Instant);
export const work = profileId("work");
const personal = profileId("personal");
const absent = profileId("absent");
const id = Schema.decodeUnknownSync(TaskId)("A");
const version = Schema.decodeUnknownSync(Version);
const hour = 3_600_000;
const row = Schema.decodeUnknownSync(
  Schema.StructWithRest(
    Schema.Struct({ event: Schema.fromJsonString(Schema.Unknown) }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);
const history = Schema.decodeUnknownSync(OpLogEntry);
function assertTypedError(
  error: unknown,
  expected: {
    readonly _tag: string;
    readonly message: string;
    readonly locked_until?: string;
  },
) {
  assert.ok(error instanceof Error);
  const fields = Schema.Struct({
    _tag: Schema.String,
    message: Schema.String,
    exit_code: Schema.Number,
    exit_meaning: Schema.String,
    locked_until: Schema.optionalKey(Schema.NullOr(Schema.String)),
  });
  assert.deepEqual(Schema.decodeUnknownSync(fields)(error), expected);
}

export async function credentialCases(db: string, passphrase: string) {
  assert.equal(CredentialInfo, DomainCredentialInfo);
  assert.equal(TokenOptions, DomainTokenOptions);

  const initial = Math.floor(Date.now() / 60000) * 60000;
  let now = initial;
  const clock = () => now;
  const stamp = (t: number) => time(new Date(t).toISOString());
  const pass = { passphrase };
  const wrong = { passphrase: "fixture wrong passphrase" };
  const locked = {
    _tag: "TooManySignIns",
    message: `Sign-in is locked after 10 wrong passphrases until ${stamp(initial + hour)}. Wait, or run todo reset-passphrase on this Mac.`,
    locked_until: stamp(initial + hour),
    ...exitAuth,
  };
  const denied = { kind: "auth_refused", detail: "profile_scope" };
  const build = typeof TODO_BUILD_ID === "string" ? TODO_BUILD_ID : "dev";
  const recorder = initializeRecording(
    new URL(import.meta.url),
    build,
    initializeEngine(),
    db,
  );
  if (!recorder) throw new Error("Expected a packaged Recorder");
  const receipts: ReturnType<typeof recorder.recorder.observe>[] = [];
  const options = {
    now: clock,
    observe(sample: SpanSample) {
      assert.equal(decodeSpanSample(sample)._tag, "Some");
      receipts.push(recorder.recorder.observe(sample));
    },
  };
  let revokeDuringRefusal: (() => void) | undefined;
  const receiptsStorage = {
    observe(sample: { readonly stage: string }) {
      if (sample.stage === "wal.rollback" && revokeDuringRefusal) {
        const revoke = revokeDuringRefusal;
        revokeDuringRefusal = undefined;
        revoke();
      }
    },
  };

  const secrets = await useRuntime(
    db,
    async ({ authority, store }) => {
      return useAuthHttp(authority, async (origin) => {
        const open = await clientFor(origin);
        const session = await Effect.runPromise(
          open.signIn.signIn({ payload: pass }),
        );
        assert.equal(/^ses_[0-9a-f]{64}$/.test(session.credential), true);
        assert.equal(session.expires_at, stamp(initial + 7 * 24 * hour));
        assert.equal(session.scope, "read-write");
        assert.equal(session.operation_position, undefined);
        const owner = await clientFor(origin, session.credential);
        const rw = await Effect.runPromise(
          owner.credentials.issueToken({
            payload: { name: "writer", profile: work, scope: "read-write" },
          }),
        );
        const ro = await Effect.runPromise(
          owner.credentials.issueToken({
            payload: {
              name: "reader",
              profile: work,
              scope: "read-only",
              expires_at: stamp(initial + 2 * hour),
            },
          }),
        );
        assert.equal(/^tok_[0-9a-f]{64}$/.test(rw.credential), true);
        assert.equal(rw.expires_at, stamp(initial + 90 * 24 * hour));
        assert.equal(ro.expires_at, stamp(initial + 2 * hour));
        assert.deepEqual(rw.operation_position, {
          generation: "initial",
          seq: store.readCut(() => null).marker.seq - 1,
        });
        const listed = await Effect.runPromise(owner.credentials.listTokens());
        assert.deepEqual(
          listed.map((item) => item.name),
          ["reader", "writer"],
        );
        assert.equal(
          listed.some((item) => Object.hasOwn(item, "credential")),
          false,
        );

        const bearer = (secret: string) => ({
          Authorization: `Bearer ${secret}`,
        });
        const forcedOwner = await clientFor(origin, rw.credential);
        assertTypedError(
          await Effect.runPromise(
            Effect.flip(forcedOwner.credentials.listTokens()),
          ),
          { _tag: "Forbidden", message: "owner_required", ...exitAuth },
        );
        const ownerOnly = await response(origin, "/auth/tokens", 403, {
          headers: bearer(ro.credential),
        });
        assert.deepEqual(await ownerOnly.json(), {
          _tag: "Forbidden",
          message: "owner_required",
          ...exitAuth,
        });
        const unknown = await response(origin, "/auth/tokens", 401, {
          headers: bearer(rw.id),
        });
        assert.deepEqual(await unknown.json(), {
          _tag: "Unauthorized",
          message: "invalid_credential",
          ...exitAuth,
        });
        const duplicate = await response(
          origin,
          "/auth/tokens",
          401,
          post(
            { name: "writer", profile: work, scope: "read-only" },
            session.credential,
          ),
        );
        assert.deepEqual(await duplicate.json(), {
          _tag: "Unauthorized",
          message: "invalid_request",
          ...exitAuth,
        });
        const unknownName = await response(
          origin,
          "/auth/tokens/unissued",
          401,
          {
            method: "DELETE",
            headers: bearer(session.credential),
          },
        );
        assert.deepEqual(await unknownName.json(), {
          _tag: "Unauthorized",
          message: "invalid_request",
          ...exitAuth,
        });

        const created = await authority.append({
          credential: rw.credential,
          profile: work,
          occurredAt: stamp(now),
          generation: 1,
          command: { id, kind: "CreateTask", title: "Scratch Task A" },
        });
        if (created.kind !== "Committed")
          throw new Error("Expected a committed Task from scoped write");
        assert.equal(created.task.version, 1);
        assert.deepEqual(created.position, {
          generation: "initial",
          seq: created.seq,
        });
        const authRead = { credential: ro.credential, profile: work };
        const show = authority.showTask(authRead, id);
        assert.equal(show.kind, "read");
        if (show.kind !== "read")
          throw new Error("Expected authorized point read");
        assert.equal(show.value?.title, "Scratch Task A");
        assert.deepEqual(show.marker, { generation: 1, seq: created.seq });
        const event = authority.taskHistory(authRead, id);
        assert.equal(event.kind, "read");
        if (event.kind !== "read")
          throw new Error("Expected authorized History");
        assert.deepEqual(
          event.value.map((operation) => [
            operation.actor,
            operation.event.kind,
          ]),
          [[rw.id, "TaskCreated"]],
        );
        assert.equal(
          authority.showTask(
            { credential: session.credential, profile: absent },
            id,
          ).kind,
          "profile_absent",
        );
        assert.deepEqual(
          authority.taskHistory({ ...authRead, profile: personal }, id),
          denied,
        );
        assert.deepEqual(
          authority.showTask({ ...authRead, profile: absent }, id),
          denied,
        );
        const handle = authority.authorizeProfile(authRead);
        if (handle.kind !== "read")
          throw new Error("Expected a verified Profile grant");

        const edit = {
          profile: work,
          occurredAt: stamp(now),
          generation: 1,
          command: {
            kind: "EditTask",
            id,
            expectedVersion: version(2),
            changes: { title: "Other" },
          },
        } as const;
        assert.deepEqual(
          await authority.append({
            ...edit,
            credential: ro.credential,
            generation: 2,
          }),
          { kind: "auth_refused", detail: "write_scope" },
        );
        assert.deepEqual(
          await authority.append({
            ...edit,
            credential: rw.credential,
            profile: personal,
          }),
          denied,
        );
        const stale = await authority.append({
          ...edit,
          credential: rw.credential,
          generation: 2,
        });
        assert.equal(
          stale.kind === "Refused" && stale.reason === "stale_generation",
          true,
        );
        const conflict = await authority.append({
          ...edit,
          credential: rw.credential,
        });
        assert.equal(
          conflict.kind === "Conflict" && conflict.latest?.version === 1,
          true,
        );

        const revocable = await Effect.runPromise(
          owner.credentials.issueToken({
            payload: { name: "rollback", profile: work, scope: "read-write" },
          }),
        );
        revokeDuringRefusal = () => {
          authority.revokeToken(session.credential, "rollback");
        };
        const withoutWitness = await authority.append({
          ...edit,
          credential: revocable.credential,
        });
        assert.deepEqual(withoutWitness, {
          kind: "auth_refused",
          detail: "revoked",
        });
        assert.equal(revokeDuringRefusal, undefined);

        const wakeToken = await Effect.runPromise(
          owner.credentials.issueToken({
            payload: { name: "wake", profile: work, scope: "read-write" },
          }),
        );
        const afterWake = await authority.append(
          {
            ...edit,
            credential: wakeToken.credential,
            command: {
              ...edit.command,
              expectedVersion: version(1),
              changes: { title: "Committed before wake" },
            },
          },
          async () => {
            await Promise.resolve();
            assert.equal(
              authority.revokeToken(session.credential, "wake").kind,
              "revoked",
            );
          },
        );
        assert.deepEqual(afterWake, {
          kind: "auth_refused",
          detail: "revoked",
        });
        const committed = authority.showTask(authRead, id);
        assert.equal(
          committed.kind === "read" && committed.value?.title,
          "Committed before wake",
        );
        assert.equal(authority.revalidate(handle.value).kind, "active");

        const attempts = Array.from({ length: 4 }, () =>
          authority.signIn(wrong.passphrase),
        );
        const busy = await response(origin, "/auth/sessions", 429, post(pass));
        assert.deepEqual(await busy.json(), {
          _tag: "TooManySignIns",
          message:
            "Too many sign-in attempts are in progress. Retry in a moment.",
          locked_until: null,
          ...exitAuth,
        });
        assert.deepEqual(
          await Promise.all(attempts),
          Array.from({ length: 4 }, () => ({
            kind: "auth_refused",
            detail: "invalid_passphrase",
          })),
        );
        const unauthorized = {
          _tag: "Unauthorized",
          message: "invalid_passphrase",
          ...exitAuth,
        };
        assertTypedError(
          await Effect.runPromise(
            Effect.flip(open.signIn.signIn({ payload: wrong })),
          ),
          unauthorized,
        );
        for (let count = 5; count < 10; count++) {
          const bad = await response(
            origin,
            "/auth/sessions",
            401,
            post(wrong),
          );
          assert.deepEqual(await bad.json(), unauthorized);
        }
        const refusal = await response(
          origin,
          "/auth/sessions",
          429,
          post(pass),
        );
        assert.deepEqual(await refusal.json(), locked);
        assertTypedError(
          await Effect.runPromise(
            Effect.flip(open.signIn.signIn({ payload: pass })),
          ),
          locked,
        );
        assert.equal(
          (await Effect.runPromise(owner.credentials.listTokens())).length,
          4,
        );
        assert.equal(authority.revalidate(handle.value).kind, "active");
        return { session, ro, rw, revocable, wakeToken };
      });
    },
    options,
    receiptsStorage,
  );

  await useRuntime(
    db,
    async ({ authority, store }) => {
      await useAuthHttp(authority, async (origin) => {
        const owner = await clientFor(origin, secrets.session.credential);
        const afterRestart = await response(
          origin,
          "/auth/sessions",
          429,
          post(pass),
        );
        assert.deepEqual(await afterRestart.json(), locked);
        assert.equal(
          (await Effect.runPromise(owner.credentials.listTokens())).length,
          4,
        );
        const read = { credential: secrets.ro.credential, profile: work };
        const verified = authority.authorizeProfile(read);
        if (verified.kind !== "read")
          throw new Error(
            "Expected prior Access Token to remain valid after restart",
          );
        now = initial + hour;
        const retry = await response(
          origin,
          "/auth/sessions",
          401,
          post(wrong),
        );
        assert.equal((await retry.json()).message, "invalid_passphrase");
        const session = await Effect.runPromise(
          (await clientFor(origin)).signIn.signIn({ payload: pass }),
        );
        const control = await clientFor(origin, session.credential);
        now = initial + 2 * hour;
        assert.deepEqual(authority.revalidate(verified.value), {
          kind: "auth_refused",
          detail: "expired",
        });
        assert.deepEqual(authority.showTask(read, id), {
          kind: "auth_refused",
          detail: "expired",
        });
        await Effect.runPromise(
          control.credentials.revokeToken({ params: { name: "writer" } }),
        );
        await Effect.runPromise(
          control.credentials.revokeToken({ params: { name: "writer" } }),
        );
        assert.deepEqual(
          authority.taskHistory(
            { credential: secrets.rw.credential, profile: work },
            id,
          ),
          { kind: "auth_refused", detail: "revoked" },
        );
        now = initial + 7 * 24 * hour;
        assertTypedError(
          await Effect.runPromise(Effect.flip(owner.credentials.listTokens())),
          { _tag: "Unauthorized", message: "expired", ...exitAuth },
        );
        const signedOut = await response(origin, "/auth/session", 204, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${session.credential}` },
        });
        assert.equal(await signedOut.text(), "");
        assertTypedError(
          await Effect.runPromise(
            Effect.flip(control.credentials.listTokens()),
          ),
          { _tag: "Unauthorized", message: "revoked", ...exitAuth },
        );

        const persisted = store.readCut((lease) => ({
          owner: lease.all("SELECT passphrase_hash FROM owner"),
          credentials: lease.all("SELECT id, secret_hash FROM credentials"),
          facts: lease
            .all(
              "SELECT seq,actor,profile,event,from_version,to_version,outcome,reason FROM op_log ORDER BY seq",
            )
            .map((fact) => history(row(fact))),
        })).value;
        const [{ passphrase_hash: phc }] = Schema.decodeUnknownSync(
          Schema.Tuple([Schema.Struct({ passphrase_hash: Schema.String })]),
        )(persisted.owner);
        assert.equal(/^\$argon2id\$v=19\$m=65536,t=3,p=\d+\$/.test(phc), true);
        assert.equal(await Bun.password.verify(passphrase, phc), true);
        const hashes = Schema.decodeUnknownSync(
          Schema.Array(
            Schema.Struct({
              id: Schema.String,
              secret_hash: Schema.String,
            }),
          ),
        )(persisted.credentials);
        for (const value of [...Object.values(secrets), session]) {
          const stored = hashes.find(
            (item) => item.id === value.id,
          )?.secret_hash;
          assert.equal(
            stored ===
              createHash("sha256").update(value.credential).digest("hex"),
            true,
          );
        }
        const authFailures = persisted.facts.filter(
          (fact) =>
            fact.event.kind === "AuthAttemptRejected" &&
            fact.event.detail === "invalid_passphrase",
        );
        assert.equal(authFailures.length, 11);
        const revocations = persisted.facts.filter(
          (fact) =>
            fact.event.kind === "AuthChanged" &&
            fact.event.action === "revokeToken" &&
            fact.event.credential_id === secrets.rw.id,
        );
        assert.equal(revocations.length, 1);
        const data = JSON.stringify(persisted);
        for (const secret of [
          passphrase,
          ...Object.values(secrets).map((value) => value.credential),
          session.credential,
        ])
          assert.equal(data.includes(secret), false);
        for (const suffix of ["", "-wal", "-shm"]) {
          if (existsSync(db + suffix)) {
            const bytes = readFileSync(db + suffix);
            assert.equal(bytes.includes(passphrase), false);
            for (const token of [...Object.values(secrets), session])
              assert.equal(bytes.includes(token.credential), false);
          }
        }
      });
    },
    options,
  );

  await Promise.all(receipts).then((stored) => {
    assert.equal(stored.length > 0, true);
    assert.equal(
      stored.every((receipt) => receipt.kind === "stored"),
      true,
    );
  });
  await recorder.recorder.close();
  const recorderDirectory = join(dirname(db), "diagnostic-recordings");
  const files = existsSync(recorderDirectory)
    ? readdirSync(recorderDirectory)
    : [];
  assert.equal(
    files.some((file) => file.endsWith(".db")),
    true,
  );
  for (const file of files.filter((name) => name.includes(".db"))) {
    const contents = readFileSync(join(recorderDirectory, file));
    assert.equal(contents.includes(passphrase), false);
    for (const value of Object.values(secrets))
      assert.equal(contents.includes(value.credential), false);
  }

  controlDatabase(db, (sqlite) =>
    sqlite.exec(`
    CREATE TRIGGER deny_issue BEFORE INSERT ON op_log
    WHEN json_extract(NEW.event, '$.action') = 'issueToken'
    BEGIN SELECT RAISE(ABORT, 'fixture transaction failure'); END;
  `),
  );
  now = initial + 3 * hour;
  await useRuntime(
    db,
    async ({ authority }) => {
      await useAuthHttp(authority, async (origin) => {
        const open = await clientFor(origin);
        const session = await Effect.runPromise(
          open.signIn.signIn({ payload: pass }),
        );
        const failure = await response(
          origin,
          "/auth/tokens",
          500,
          post(
            { name: "rolled-back", scope: "read-only", profile: work },
            session.credential,
          ),
        );
        assert.deepEqual(await failure.json(), {
          _tag: "InternalError",
          message: "Storage operation failed",
          exit_code: 1,
          exit_meaning: "runtime failure",
        });
        const owner = await clientFor(origin, session.credential);
        assert.equal(
          (await Effect.runPromise(owner.credentials.listTokens())).some(
            (token) => token.name === "rolled-back",
          ),
          false,
        );
      });
    },
    { now: clock },
  );
}
