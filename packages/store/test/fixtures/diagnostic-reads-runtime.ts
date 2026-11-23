import { mkdirSync, writeFileSync } from "node:fs";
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
  readEntityCounts,
  readLastReminderFired,
  readNewestSeq,
  readOperationCounts,
  readOperationsSince,
  readPendingReminders,
  readProfileNames,
  readRecentOperations,
  readStorageBytes,
  readTableCounts,
  runDueWork,
  type Store,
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
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({
          path,
          walByteLimit: 64 * 1024 * 1024,
          ...(credentialUsed && { credentialUsed }),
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

console.log(JSON.stringify(result));
