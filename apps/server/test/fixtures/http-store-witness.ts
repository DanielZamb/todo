import assert from "node:assert/strict";
import { createSecretKey } from "node:crypto";
import {
  CreateConflict,
  DependencyRejected,
  exitStatus,
  InvalidTask,
} from "@todo/contract";
import document from "@todo/contract/openapi.json" with { type: "text" };
import {
  createSeries,
  createTask,
  deleteTask,
  editTask,
  Instant,
  inputLimits,
  ProfileId,
  RecurrenceInput,
  SeriesId,
  TaskId,
  type TaskWriteCommand,
  Version,
} from "@todo/domain";
import {
  createAuthority,
  FeedWake,
  initializeOwnerAndProfile,
  openStore,
  readPublicPosition,
  type Store,
} from "@todo/store";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter } from "effect/http";
import { withWriter } from "../../../../packages/store/src/sqlite/store.ts";
import { replayCoverage } from "../../src/feed/coverage.ts";
import { createCursorCodec } from "../../src/feed/cursor.ts";
import { viewClock } from "../../src/feed/view-clock.ts";
import { todoRoutes } from "../../src/http/router.ts";
import { httpSpans } from "../../src/http/tracing.ts";
import { controlDatabase } from "./control-database.ts";
import { recordProfileDeletion } from "./profile-deletion-record.ts";

const instant = Schema.decodeUnknownSync(Instant);
const profile = Schema.decodeUnknownSync(ProfileId)("work");
const decodeId = Schema.decodeUnknownSync(TaskId);
const version = Schema.decodeUnknownSync(Version);
const [mode, path] = process.argv.slice(2);
if (!path) throw new Error("Expected a scratch database path");

const documentPaths = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      paths: Schema.Record(
        Schema.String,
        Schema.Record(Schema.String, Schema.Unknown),
      ),
    }),
  ),
);

function installFault(path: string) {
  controlDatabase(path, (db) =>
    db.exec(`
    CREATE TRIGGER scratch_fail_task_write BEFORE UPDATE ON tasks
    WHEN json_extract(NEW.payload, '$.title') = 'Refuse in projection'
    BEGIN SELECT RAISE(ABORT, 'controlled write failure'); END
  `),
  );
}

function registeredRoutes(
  store: Store,
  authority: ReturnType<typeof createAuthority>,
) {
  return Effect.gen(function* () {
    const methods: string[] = [];
    const observer = Layer.effect(HttpRouter.HttpRouter)(
      Effect.map(HttpRouter.make, (router) => ({
        ...router,
        add: (method, path, handler, options) =>
          router.add(method, path, handler, options).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                methods.push(`${method} ${path}`);
              }),
            ),
          ),
        addAll: (routes) =>
          router.addAll(routes).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                for (const { method, path } of routes)
                  methods.push(
                    `${method} ${path.replace(/:([^/]+)/gu, "{$1}")}`,
                  );
              }),
            ),
          ),
      })),
    );
    const spans = httpSpans();
    const feeds = {
      signal: new AbortController().signal,
      wake: new FeedWake(),
      patch: {
        codec: createCursorCodec(createSecretKey(Buffer.alloc(32))),
        coverage: replayCoverage(spans.observe),
        clock: viewClock,
        observe: spans.observe,
      },
    };
    yield* Layer.build(
      todoRoutes({ store, authority, build: "dev", spans, feeds }).pipe(
        Layer.provide(observer),
      ),
    );
    const expected = Object.entries(documentPaths(document).paths).flatMap(
      ([path, routes]) =>
        Object.keys(routes).map((method) => `${method.toUpperCase()} ${path}`),
    );
    assert.equal(expected.length, 57);
    assert.deepEqual(methods.sort(), [...expected, "GET /openapi.json"].sort());
    return expected.length;
  });
}

async function rejectionCases(store: Store) {
  const secret = (await Bun.stdin.text()).trim();
  if (secret.length < 12)
    throw new Error("Expected a generated proof passphrase on stdin");
  let time = Date.now();
  assert.deepEqual(
    await initializeOwnerAndProfile(
      store,
      { profile, passphrase: secret },
      () => time,
    ),
    {
      kind: "initialized",
      operation_position: { generation: "initial", seq: 1 },
    },
  );
  const authority = createAuthority(store, { now: () => time });
  const signed = await authority.signIn(secret);
  if (signed.kind !== "issued") throw new Error("Scratch sign-in failed");
  const credential = signed.issued.credential;
  const command = (
    command: TaskWriteCommand,
    wake?: () => void | Promise<void>,
  ) =>
    authority.append(
      {
        profile,
        credential,
        command,
        occurredAt: instant(new Date(time).toISOString()),
        generation: store.readCut(() => undefined).marker.generation,
      },
      wake,
    );
  const assertCreateConflictNull = (
    result: Awaited<ReturnType<typeof command>>,
  ) => {
    assert.equal(result.kind, "Conflict");
    assert.equal(result.latest, null);
    assert.deepEqual(
      Schema.decodeUnknownSync(CreateConflict)({
        _tag: "Conflict",
        ...exitStatus(4),
        latest: result.latest,
      }),
      { _tag: "Conflict", ...exitStatus(4), latest: null },
    );
  };

  const task = decodeId("collision");
  const first = await createTask(task, { title: "Original" }, command);
  assert.equal(first.kind, "Committed");
  assert.deepEqual(first.position, { generation: "initial", seq: first.seq });

  const duplicate = await createTask(task, { title: "Collision" }, command);
  assertCreateConflictNull(duplicate);

  const seriesTask = decodeId("series-collision");
  const recurrence = Schema.decodeUnknownSync(RecurrenceInput)({
    dtstart: { kind: "date", date: "2026-03-06" },
    rrule: "FREQ=DAILY;COUNT=5",
    exdate: [],
  });
  const firstSeries = await createSeries(
    seriesTask,
    { task: { title: "Series Original" }, recurrence },
    command,
  );
  assert.equal(firstSeries.kind, "Committed");
  assert.deepEqual(firstSeries.position, {
    generation: "initial",
    seq: firstSeries.seq,
  });
  assert.equal(
    Schema.is(SeriesId)(firstSeries.task.occurrence?.series_id),
    true,
  );

  const duplicateSeries = await createSeries(
    seriesTask,
    { task: { title: "Series Collision" }, recurrence },
    command,
  );
  assertCreateConflictNull(duplicateSeries);

  const cycle = decodeId("cycle");
  const self = await createTask(
    cycle,
    { title: "Cycle", depends_on: [cycle] },
    command,
  );
  assert.equal(self.kind, "Refused");
  assert.equal(self.reason, "dependency_cycle");
  const witness = Schema.decodeUnknownSync(DependencyRejected)(
    self.dependency_error,
  );
  assert.equal(witness.code, "dependency_cycle");

  const invalid = await deleteTask(
    decodeId("x".repeat(inputLimits.id + 1)),
    { from_version: version(1) },
    command,
  );
  assert.equal(invalid.kind, "Refused");
  assert.equal(invalid.reason, "validation");
  assert.deepEqual(
    Schema.encodeSync(InvalidTask)(
      new InvalidTask({ message: invalid.reason }),
    ),
    {
      _tag: "InvalidTask",
      ...exitStatus(2),
      message: "validation",
    },
  );

  const beforeFailure = store.readCut(readPublicPosition).value;
  const failed = await editTask(
    task,
    { from_version: version(1), changes: { title: "Refuse in projection" } },
    command,
  );
  assert.equal(failed.kind, "Failed");
  assert.equal(failed.stage, "write");
  assert.equal("position" in failed, false);
  assert.deepEqual(store.readCut(readPublicPosition).value, beforeFailure);
  const unchanged = authority.showTask({ credential, profile }, task);
  assert.equal(unchanged.kind, "read");
  assert.equal(unchanged.value?.title, "Original");
  assert.equal(unchanged.value?.version, 1);

  const stale = await editTask(
    task,
    { from_version: version(1), changes: { title: "Committed before wake" } },
    (write) =>
      command(write, async (...args) => {
        assert.equal(args.length, 0);
        await Promise.resolve();
        withWriter(store, (writer) =>
          writer.run(
            "UPDATE store_state SET generation = generation + 1 WHERE singleton = 1",
          ),
        );
      }),
  );
  assert.deepEqual(stale, {
    kind: "Refused",
    reason: "stale_generation",
    seq: null,
  });
  assert.equal(store.readCut(readPublicPosition).value.generation, "initial");
  assert.equal(store.readCut(() => undefined).marker.generation, 2);

  const expired = await editTask(
    task,
    { from_version: version(2), changes: { title: "Committed before expiry" } },
    (write) =>
      command(write, async (...args) => {
        assert.equal(args.length, 0);
        await Promise.resolve();
        time += 8 * 24 * 60 * 60 * 1000;
      }),
  );
  assert.deepEqual(expired, { kind: "auth_refused", detail: "expired" });
  const active = await authority.signIn(secret);
  if (active.kind !== "issued")
    throw new Error("Scratch sign-in after expiry failed");
  const saw = authority.showTask(
    { credential: active.issued.credential, profile },
    task,
  );
  assert.equal(saw.kind, "read");
  assert.equal(saw.value?.version, 3);
}

const storeOptions = { path, walByteLimit: 64 * 1024 * 1024 };
if (mode === "rules") {
  await Effect.runPromise(Effect.scoped(openStore(storeOptions)));
  installFault(path);
}

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const store = yield* openStore(storeOptions);
      if (mode === "seed") {
        const profileInfo = yield* Effect.sync(() =>
          withWriter(store, (writer) =>
            Schema.decodeUnknownSync(
              Schema.Struct({
                id: ProfileId,
                name: Schema.String,
                created_at: Instant,
                updated_at: Instant,
              }),
            )(
              writer.all(
                "SELECT id, name, created_at, updated_at FROM profiles WHERE id = ?",
                "deleted",
              )[0],
            ),
          ),
        );
        const tokenIds = yield* Effect.sync(
          () =>
            store.readCut((reader) =>
              Schema.decodeUnknownSync(
                Schema.Array(Schema.Struct({ id: Schema.String })),
              )(
                reader.all(
                  "SELECT id FROM credentials WHERE profile = ? AND revoked_at IS NULL",
                  profileInfo.id,
                ),
              ).map(({ id }) => id),
            ).value,
        );
        assert.equal(tokenIds.length, 1);
        recordProfileDeletion(
          store,
          profileInfo,
          instant(new Date().toISOString()),
          tokenIds,
        );
      } else if (mode === "rules") {
        const registered = yield* registeredRoutes(
          store,
          createAuthority(store),
        );
        yield* Effect.promise(() => rejectionCases(store));
        process.stdout.write(
          `${JSON.stringify({
            registered,
            create_conflict: 409,
            create_series_conflict: 409,
            create_cycle: 422,
            delete_validation: "typed-refusal",
            persistence: "rolled-back",
            generation: "post-wake-refused",
            authority: "post-wake-expired",
          })}\n`,
        );
      } else {
        return yield* Effect.die(new Error("Expected rules or seed"));
      }
    }),
  ),
);

if (mode === "seed") {
  installFault(path);
  process.stdout.write('{"seed":"committed-deletion-and-projection-fault"}\n');
}
