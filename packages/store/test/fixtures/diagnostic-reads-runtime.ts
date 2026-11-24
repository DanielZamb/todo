import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  type CreateTaskInput,
  createTask,
  deleteTask,
  Instant,
  ProfileId,
  type TaskAppend,
  TaskId,
  TaskTime,
  type TaskWriteResult,
  transitionTask,
  Version,
} from "@todo/domain";
import { Effect, Schema } from "effect";
import {
  append,
  createAuthority,
  initializeOwnerAndProfile,
  openStore,
  readActiveCredentials,
  readAttachmentFacts,
  readDiagnosticFacts,
  readDiagnosticSample,
  readEntityCounts,
  readLastReminderFired,
  readNewestSeq,
  readOperationCounts,
  readOperationsSince,
  readPendingReminders,
  readProfileNames,
  readRecentOperations,
  readSnapshotFacts,
  readStorageBytes,
  readTableCounts,
  runDueWork,
  type Store,
  type StoreOptions,
} from "../../src/index.ts";
import { attachmentFilesOf } from "../../src/sqlite/store.ts";
import type { ReadLease, SyncBody } from "../../src/sqlite/transactions.ts";

// The Diagnostics reads of M6-8a against a real Store with the real schema, and
// the Store's credentialUsed listener. Time moves only when the fixture moves it.
const directory = process.argv[2];
if (!directory) throw new Error("Expected a scratch directory");
const path = join(directory, "todo.db");
const work = ProfileId.make("work");
const other = ProfileId.make("other");
const passphrase = "one private diagnostic reads fixture passphrase";
const start = Date.parse("2026-11-21T12:00:00.000Z");
const minute = 60_000;
const hour = 3_600_000;
let time = start;
const now = () => time;
const iso = (at: number) => new Date(at).toISOString();
const at = (utc: string, time_zone: string) =>
  Schema.decodeUnknownSync(TaskTime)({ kind: "instant", utc, time_zone });

type Use = [id: string, time: number];
const used: Use[] = [];
const listener = (id: string, when: number) => {
  used.push([id, when]);
};

function useStore<A>(
  credentialUsed: ((id: string, time: number) => void) | undefined,
  run: (store: Store) => Promise<A>,
  observe?: StoreOptions["observe"],
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({
          path,
          walByteLimit: 64 * 1024 * 1024,
          ...(credentialUsed && { credentialUsed }),
          ...(observe && { observe }),
        }),
        (store) => Effect.promise(() => run(store)),
      ),
    ),
  );
}

function commands(store: Store, scope = work) {
  const bound: TaskAppend = (command) =>
    append(store, {
      actor: "owner fixture",
      profile: scope,
      generation: store.readCut(() => null).marker.generation,
      occurredAt: Instant.make(iso(time)),
      command,
    });
  const committed = async (result: Promise<TaskWriteResult>) => {
    const done = await result;
    if (done.kind !== "Committed") throw new Error(JSON.stringify(done));
    return done;
  };
  return {
    create: (
      name: string,
      title: string,
      fields: Omit<CreateTaskInput, "title"> = {},
    ) => committed(createTask(TaskId.make(name), { title, ...fields }, bound)),
    complete: (name: string, expected: number) =>
      committed(
        transitionTask(
          TaskId.make(name),
          { from_version: Version.make(expected), action: "complete" },
          bound,
        ),
      ),
    delete: (name: string, expected: number) =>
      committed(
        deleteTask(
          TaskId.make(name),
          { from_version: Version.make(expected) },
          bound,
        ),
      ),
  };
}

const result: Record<string, unknown> = {};
let liveSecret = "";
let liveName = "";
let liveId = "";
let sessionSecret = "";
let sessionId = "";
let revokedSecret = "";
let revokedId = "";

// 1: the credentials Diagnostics lists, and the listener, on the real Store.
await useStore(listener, async (store) => {
  const initialized = await initializeOwnerAndProfile(
    store,
    { profile: work, passphrase },
    now,
  );
  if (initialized.kind !== "initialized") throw new Error("Expected an Owner");
  const second = await initializeOwnerAndProfile(
    store,
    { profile: other },
    now,
  );
  if (second.kind !== "initialized")
    throw new Error("Expected a second Profile");
  const authority = createAuthority(store, { now });
  const signedIn = await authority.signIn(passphrase);
  if (signedIn.kind !== "issued") throw new Error("Expected a Session");
  const session = signedIn.issued;
  const issue = (name: string, offset: number) => {
    const issued = authority.issueToken(session.credential, {
      name,
      profile: null,
      scope: "read-only",
      expires_at: Instant.make(iso(start + offset)),
    });
    if (issued.kind !== "issued") throw new Error(`Expected Token ${name}`);
    return issued.issued;
  };
  const live = issue("live", 2 * hour);
  const edge = issue("edge", hour);
  const soon = issue("soon", 30 * minute);
  const revoked = issue("revoked", 2 * hour);
  if (authority.revokeToken(session.credential, "revoked").kind !== "revoked")
    throw new Error("Expected a revoked Token");
  liveSecret = live.credential;
  liveName = live.name ?? "";
  liveId = live.id;
  sessionSecret = session.credential;
  sessionId = session.id;
  revokedSecret = revoked.credential;
  revokedId = revoked.id;
  const names = new Map<string, string>([
    [session.id, "session"],
    [live.id, "live"],
    [edge.id, "edge"],
    [soon.id, "soon"],
    [revoked.id, "revoked"],
  ]);
  const uses = () => used.map(([id, when]) => [names.get(id), when]);
  const bearer = (secret: string) => {
    const answer = authority.authenticateProfile({
      credential: secret,
      profile: work,
    });
    return answer.kind === "auth_refused" ? answer.detail : "allowed";
  };

  // Every issueToken and the revoke authenticated the Session in a write lease.
  result.afterSetup = uses();
  used.length = 0;
  // A read lease: the live Token is allowed, and told; the revoked one is refused.
  result.live = { answer: bearer(live.credential), uses: uses() };
  used.length = 0;
  result.revoked = { answer: bearer(revoked.credential), uses: uses() };
  time = start + hour;
  result.edge = { answer: bearer(edge.credential), uses: uses() };
  result.soon = { answer: bearer(soon.credential), uses: uses() };
  time = start;

  const listed = (when: number, limit?: number) =>
    store.readCut((reader) => {
      const answer = readActiveCredentials(reader, when, limit);
      return {
        names: answer.credentials.map(
          ({ id, name }) => name ?? names.get(id) ?? id,
        ),
        kinds: answer.credentials.map(({ kind }) => kind),
        total: answer.total,
      };
    }).value;
  // A revoked Token is never listed; the Tokens expiring at 30 min and at
  // exactly one hour are out from those moments; a Session has no name.
  result.credentials = {
    atStart: listed(start),
    beforeEdge: listed(start + hour - 1),
    atEdge: listed(start + hour),
    limited: listed(start, 2),
  };
  used.length = 0;
});

// 2: pending reminders, the last ReminderFired, and the operations, by the
// real schema.
await useStore(listener, async (store) => {
  const mine = commands(store);
  const elsewhere = commands(store, other);
  time = start;
  await mine.create("due-a", "Due A", {
    due_at: at(iso(start + 30 * minute), "UTC"),
  });
  await mine.create("due-b", "Due B", {
    due_at: at(iso(start + 90 * minute), "UTC"),
  });
  await mine.create("plain", "Plain");
  await mine.create("closed", "Closed", {
    due_at: at(iso(start + 10 * minute), "UTC"),
  });
  await mine.complete("closed", 1);
  await mine.create("gone", "Gone", {
    due_at: at(iso(start + 20 * minute), "UTC"),
  });
  await mine.delete("gone", 1);
  await elsewhere.create("elsewhere", "Elsewhere", {
    due_at: at(iso(start + 20 * minute), "UTC"),
  });

  const read = <A>(body: SyncBody<ReadLease, A>) => store.readCut(body).value;
  result.pendingBefore = read((reader) => ({
    pending: readPendingReminders(reader),
    last: readLastReminderFired(reader),
  }));
  time = start + 45 * minute;
  result.run = runDueWork(store, now);
  const fired = read((reader) =>
    reader.all(
      `SELECT seq, profile FROM op_log
        WHERE json_extract(event, '$.kind') = 'ReminderFired' ORDER BY seq`,
    ),
  );
  result.pendingAfter = read((reader) => ({
    pending: readPendingReminders(reader),
    last: readLastReminderFired(reader),
  }));
  result.fired = fired;

  // The counts and sizes.
  const tableCounts = read((reader) => readTableCounts(reader));
  result.tables = {
    sorted:
      JSON.stringify(tableCounts.map(({ name }) => name)) ===
      JSON.stringify(tableCounts.map(({ name }) => name).sort()),
    byName: Object.fromEntries(
      tableCounts
        .filter(({ name }) =>
          [
            "credentials",
            "op_log",
            "profiles",
            "projects",
            "purged_tasks",
            "series",
            "sqlite_sequence",
            "tags",
            "tasks",
          ].includes(name),
        )
        .map(({ name, count }) => [name, count]),
    ),
  };
  result.entities = read((reader) => readEntityCounts(reader));
  result.attachmentFacts = read((reader) => readAttachmentFacts(reader));
  result.profiles = read((reader) => readProfileNames(reader));

  // The operations.
  const counts = read((reader) => readOperationCounts(reader));
  result.operations = {
    counts,
    newestIsMarker:
      read((reader) => readNewestSeq(reader)) ===
      store.readCut(() => null).marker.seq,
    // After 12:44: the two reminders (12:45) and the two refusals the fixture
    // caused at 13:00, which the store audited. After 12:50: the refusals only.
    sinceReminders: read((reader) =>
      readOperationsSince(reader, Instant.make(iso(start + 44 * minute))),
    ),
    sinceAudit: read((reader) =>
      readOperationsSince(reader, Instant.make(iso(start + 50 * minute))),
    ),
    sinceAll: read((reader) =>
      readOperationsSince(reader, Instant.make(iso(start - hour))),
    ),
    recent: read((reader) => readRecentOperations(reader, 3)).map(
      ({ type, profile, outcome, time: when }) => ({
        type,
        profile,
        outcome,
        time: when,
      }),
    ),
    recentAll: read((reader) => readRecentOperations(reader)).length,
  };

  // The sizes: the database, and a file under the Attachment folder.
  const root = attachmentFilesOf(store).root;
  const before = readStorageBytes(store);
  // Two folders down, as a managed Attachment file is: a count that read only the
  // top of the folder would miss it.
  const nested = join(root, "work", "task");
  mkdirSync(nested, { recursive: true, mode: 0o700 });
  writeFileSync(join(nested, "witness"), Buffer.alloc(100, 1));
  const after = readStorageBytes(store);
  result.bytes = {
    root: relative(directory, root),
    databasePositive: before.database_bytes > 0,
    walNumber: Number.isInteger(before.wal_bytes),
    attachmentsBefore: before.attachment_store_bytes,
    attachmentsAfter: after.attachment_store_bytes,
  };
  result.journalPending = store.journalPending();
});

// 3: a listener that throws changes no answer.
await useStore(
  () => {
    throw new Error("the server's map is gone");
  },
  async (store) => {
    const authority = createAuthority(store, { now });
    const answer = authority.authenticateProfile({
      credential: liveSecret,
      profile: work,
    });
    result.throwingListener = {
      token: liveName,
      answer: answer.kind === "auth_refused" ? answer.detail : "allowed",
    };
  },
);

// 4: the owner read of Diagnostics and the owner permit, on the real Store. The
// clock stands at 45 minutes, where section 2 left it.
const storage: string[] = [];
const authentications: string[] = [];
await useStore(
  listener,
  async (store) => {
    const authority = createAuthority(store, {
      now,
      observe: (sample) => {
        authentications.push(sample.outcome);
      },
    });
    const rows = (sql: string) =>
      store.readCut(
        (reader) => reader.all(sql),
        () => undefined,
      ).value;
    const operationCount = () =>
      (rows("SELECT count(*) AS count FROM op_log")[0] as { count: number })
        .count;
    const rejectedReads = () =>
      rows(
        `SELECT json_extract(event,'$.detail') AS detail, actor, profile FROM op_log
          WHERE outcome = 'rejected' AND json_extract(event,'$.kind') = 'AuthAttemptRejected'
            AND json_extract(event,'$.action') = 'read' ORDER BY seq`,
      ) as { detail: string; actor: string; profile: string | null }[];
    const who = (id: string) =>
      new Map([
        [liveId, "live"],
        [sessionId, "session"],
        [revokedId, "revoked"],
      ]).get(id) ?? id;
    const uses = () => used.map(([id, when]) => [who(id), when - start]);
    const reset = () => {
      used.length = 0;
      storage.length = 0;
      authentications.length = 0;
    };

    // The Owner's Session reads: the body runs once, over one lease, and the
    // listener is told. The cut is quiet: it hands the store's observer nothing.
    reset();
    const allowed = authority.diagnosticsRead(sessionSecret, (reader, at) => ({
      at,
      facts: readDiagnosticFacts(store, reader, at),
    }));
    if (allowed.kind !== "read") throw new Error("Expected the Owner to read");
    const { facts } = allowed.value;
    result.diagnosticsRead = {
      kind: allowed.kind,
      time: allowed.time - start,
      bodyTime: allowed.value.at - start,
      uses: uses(),
      authentications: [...authentications],
      storageSamples: storage.length,
      facts: {
        profiles: facts.profiles.active.map(({ id }) => id).sort(),
        counts: facts.counts,
        lastMinute: facts.lastMinute,
        recent: facts.recent.length,
        credentials: {
          total: facts.credentials.total,
          kinds: facts.credentials.credentials.map(({ kind }) => kind).sort(),
        },
        pendingReminders: facts.pendingReminders,
        lastReminder: facts.lastReminderFired?.profile ?? null,
        snapshots: facts.snapshots.length,
        attachmentBytes: facts.bytes.attachment_store_bytes,
        journalPending: facts.journalPending,
        generation:
          typeof facts.generation === "string" && facts.generation !== "",
      },
    };

    // Any other credential is refused, the body never runs, the listener is not
    // told, and a refused read is one AuthAttemptRejected row (a repeat within
    // the minute is merged).
    reset();
    const before = rejectedReads().length;
    let ran = 0;
    const body = () => {
      ran++;
      return null;
    };
    const answer = (
      refused: ReturnType<typeof authority.diagnosticsRead<null>>,
    ) => (refused.kind === "auth_refused" ? refused.detail : refused.kind);
    const refusals = {
      token: answer(authority.diagnosticsRead(liveSecret, body)),
      again: answer(authority.diagnosticsRead(liveSecret, body)),
      revoked: answer(authority.diagnosticsRead(revokedSecret, body)),
      garbage: answer(authority.diagnosticsRead("not a credential", body)),
      none: answer(authority.diagnosticsRead("", body)),
    };
    result.diagnosticsRefused = {
      ...refusals,
      ran,
      uses: uses(),
      rows: rejectedReads()
        .slice(before)
        .map(({ detail, actor, profile }) => ({
          detail,
          actor: who(actor),
          profile,
        })),
    };

    // The permit is quiet: no row, no Span, no storage observation.
    reset();
    const operations = operationCount();
    const permits = {
      session: authority.ownerPermit(sessionSecret),
      token: authority.ownerPermit(liveSecret),
      revoked: authority.ownerPermit(revokedSecret),
      garbage: authority.ownerPermit("not a credential"),
    };
    result.permit = {
      ...permits,
      rowsAdded: operationCount() - operations,
      authentications: authentications.length,
      storageSamples: storage.length,
      uses: uses(),
    };

    // A read that is not quiet does hand the observer its samples.
    reset();
    authority.listTokens(sessionSecret);
    result.contrast = { storageSamples: storage.length > 0 };

    // The throughput sample: the newest seq and the public generation.
    reset();
    const sample = readDiagnosticSample(store);
    // Counted before the marker is read: that read is not quiet.
    const sampled = storage.length;
    result.sample = {
      seqIsMarker: sample.seq === store.readCut(() => null).marker.seq,
      generation: sample.generation === facts.generation,
      storageSamples: sampled,
    };

    // Snapshots, read from their manifests without changing a file.
    time = start + 46 * minute;
    const first = authority.createSnapshot(sessionSecret, "first");
    time = start + 47 * minute;
    const second = authority.createSnapshot(sessionSecret, "second");
    if (first.kind !== "created" || second.kind !== "created")
      throw new Error("Expected two Snapshots");
    const folder = join(directory, "snapshots");
    const staged = join(
      folder,
      "11111111-1111-4111-8111-111111111111.sqlite.tmp",
    );
    writeFileSync(staged, "staged by a process that died");
    const listed = readSnapshotFacts(store.databasePath);
    const again = authority.diagnosticsRead(sessionSecret, (reader, at) =>
      readDiagnosticFacts(store, reader, at),
    );
    result.snapshots = {
      ids: listed.map(({ id }) => id),
      expected: [second.manifest.id, first.manifest.id],
      created: listed.map(({ created_at }) => Date.parse(created_at) - start),
      sizeSum: listed.reduce((total, { size }) => total + size, 0),
      sizeExpected: first.manifest.size + second.manifest.size,
      stagedKept: existsSync(staged),
      viaRead:
        again.kind === "read" ? again.value.snapshots.length : again.kind,
      lastSnapshot: again.kind === "read" ? again.value.snapshots[0]?.id : null,
    };
  },
  (sample) => {
    storage.push(sample.operation);
  },
);

console.log(JSON.stringify(result));
