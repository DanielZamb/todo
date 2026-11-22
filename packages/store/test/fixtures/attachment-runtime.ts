import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Instant, ProfileId, TaskId, Version } from "@todo/domain";
import { Effect } from "effect";
import { profileGrants } from "../../src/authority/profile-grants.ts";
import { profileReads } from "../../src/authority/reads.ts";
import {
  createAuthority,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  openStore,
  type Store,
} from "../../src/index.ts";
import { attachmentFilesOf, withWriter } from "../../src/sqlite/store.ts";

const [mode, path] = process.argv.slice(2);
if (!path) throw new Error("Expected a scratch database path");
const engine = loadPackagedEngine();
const profile = ProfileId.make("work");
const actor = { profile };
const taskId = TaskId.make("root");
const other = TaskId.make("second");
const instant = Instant.make("2026-11-21T10:11:12.000Z");
const passphrase = "one private fixture passphrase";
const data =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const mime_type = "image/png";
const note = { kind: "link", url: "mailto:docs@example.invalid" } as const;
const site = { kind: "link", url: "https://example.invalid" } as const;
const root = join(dirname(path), "attachments");

const useStore = <A>(run: (store: Store) => Promise<A>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path, walByteLimit: 4 * 1024 * 1024 }),
        (store) => Effect.promise(() => run(store)),
      ),
    ),
  );

const upload = (from: number) =>
  ({
    kind: "upload",
    input: { from_version: Version.make(from), mime_type, data },
  }) as const;

const batchInput = {
  items: [
    { task_id: taskId, from_version: 1, attachments: [note, site] },
    { task_id: other, from_version: 1, attachments: [site] },
  ],
};

async function setup(store: Store, now?: () => number) {
  await initializeOwnerAndProfile(store, { profile, passphrase });
  await initializeOwnerAndProfile(store, {
    profile: ProfileId.make("foreign"),
  });
  const authority = createAuthority(store, now ? { now } : {});
  const session = await authority.signIn(passphrase);
  if (session.kind !== "issued") throw new Error("Could not sign in");
  const owner = { ...actor, credential: session.issued.credential };
  for (const id of [taskId, other]) {
    const task = await authority.append({
      ...owner,
      generation: 1,
      occurredAt: instant,
      command: { kind: "CreateTask", id, title: "Attachment proof" },
    });
    assert.equal(task.kind, "Committed");
  }
  return {
    authority,
    owner,
    target: { ...owner, task: taskId, generation: 1 },
  };
}

function newGeneration(store: Store) {
  withWriter(store, (writer) => {
    writer.run("UPDATE store_state SET generation = 2 WHERE singleton = 1");
  });
}

async function publication(store: Store) {
  const { authority, owner, target } = await setup(store);
  const receipt = await authority.appendAttachment(
    target,
    upload(1),
    undefined,
    async () => {
      await Promise.resolve();
      throw new Error("Notification failed after commit");
    },
  );
  if (receipt.kind !== "committed")
    throw new Error("Wake failure hid the commit");
  const image = receipt.task.attachments?.[0];
  if (image?.kind !== "image") throw new Error("Commit has no image");
  assert.equal(receipt.task.version, 2);
  assert.equal(readFileSync(image.path).toString("base64"), data);
  const scoped = authority.issueToken(owner.credential, {
    name: "writer",
    profile,
    scope: "read-write",
  });
  if (scoped.kind !== "issued") throw new Error("Could not issue token");
  const revoked = await authority.appendAttachment(
    { ...target, credential: scoped.issued.credential },
    {
      kind: "label",
      input: {
        from_version: Version.make(2),
        attachment_id: image.id,
        label: "Renamed before wake",
      },
    },
    undefined,
    async () => {
      await Promise.resolve();
      assert.equal(
        authority.revokeToken(owner.credential, "writer").kind,
        "revoked",
      );
    },
  );
  assert.deepEqual(revoked, { kind: "auth_refused", detail: "revoked" });
  const generation = await authority.appendAttachment(
    target,
    upload(3),
    ({ stage }) => {
      if (stage === "projection") newGeneration(store);
    },
    () => undefined,
  );
  assert.deepEqual(generation, {
    kind: "Refused",
    reason: "stale_generation",
    seq: null,
  });
  return owner.credential;
}

function fixtureSql(sql: string) {
  const db = new Database(path, { readwrite: true, strict: true });
  try {
    db.exec(sql);
  } finally {
    db.close(true);
  }
}

async function rollback() {
  const { owner, target, before } = await useStore(async (store) => {
    const { owner, target } = await setup(store);
    return { owner, target, before: store.readCut(() => null).marker };
  });
  const failProjection = (version: number) =>
    fixtureSql(
      `CREATE TRIGGER fail_attachment_projection BEFORE UPDATE OF payload ON tasks
      WHEN NEW.id = 'root' AND json_extract(NEW.payload, '$.version') = ${version}
      BEGIN SELECT RAISE(ABORT, 'scratch projection failure'); END`,
    );
  const dropFault = () => fixtureSql("DROP TRIGGER fail_attachment_projection");
  failProjection(2);
  await useStore(async (store) => {
    await assert.rejects(
      () => createAuthority(store).appendAttachment(target, upload(1)),
      /scratch projection failure/u,
    );
    assert.deepEqual(store.readCut(() => null).marker, before);
  });
  assert.equal(
    readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) =>
      file.endsWith(".png"),
    ).length,
    0,
  );
  dropFault();
  failProjection(3);
  await useStore(async (store) => {
    await assert.rejects(
      () => createAuthority(store).appendAttachmentBatch(owner, batchInput),
      /scratch projection failure/u,
    );
    assert.deepEqual(store.readCut(() => null).marker, before);
  });
  dropFault();
  const applied = await useStore(async (store) =>
    createAuthority(store).appendAttachmentBatch(
      owner,
      batchInput,
      undefined,
      () => newGeneration(store),
    ),
  );
  assert.deepEqual(applied, {
    kind: "Refused",
    reason: "stale_generation",
    seq: null,
  });
  return owner.credential;
}

async function readOrdering() {
  return useStore(async (store) => {
    const { authority, owner, target } = await setup(store);
    const reply = await authority.appendAttachment(target, upload(1));
    if (reply.kind !== "committed")
      throw new Error("Fixture upload was refused");
    const image = reply.task.attachments?.[0];
    if (image?.kind !== "image")
      throw new Error("Fixture has no Attachment image");
    const files = attachmentFilesOf(store);
    const cuts: { generation: number; seq: number }[] = [];
    const reads = profileReads(store, Date.now, profileGrants(), {
      read(attachment, task) {
        // A nested read cut fails if the authorized selector still owns the reader.
        cuts.push(store.readCut(() => null).marker);
        return files.read(attachment, task);
      },
    });
    const visible = reads.attachmentImage(owner, taskId, image.id);
    assert.equal(visible.kind, "read");
    if (visible.kind !== "read") throw new Error("The image read was refused");
    assert.deepEqual(visible.value, {
      kind: "image",
      image: { mime_type, data },
    });
    const missing = reads.attachmentImage(owner, other, image.id);
    assert.equal(missing.kind, "read");
    if (missing.kind !== "read") throw new Error("Expected visible Task");
    assert.deepEqual(missing.value, { kind: "missing_image" });
    return {
      cuts,
      selection: visible.marker,
      bytes: Buffer.from(data, "base64").length,
    };
  });
}

// Once armed, every read of this clock moves it on by one millisecond, so two
// reads inside one upload can never name the same instant.
async function uploadInstant() {
  const base = Date.parse("2026-11-21T12:00:00.000Z");
  let armed = false;
  let reads = 0;
  const now = () => (armed ? base + reads++ : base);
  return useStore(async (store) => {
    const { authority, owner, target } = await setup(store, now);
    armed = true;
    const reply = await authority.appendAttachment(target, upload(1));
    armed = false;
    if (reply.kind !== "committed")
      throw new Error("Fixture upload was refused");
    const image = reply.task.attachments?.[0];
    if (image?.kind !== "image")
      throw new Error("Fixture has no Attachment image");
    const history = authority.taskHistory(
      { profile, credential: owner.credential },
      taskId,
    );
    if (history.kind !== "read") throw new Error("Missing upload History");
    const added = history.value.find(
      ({ outcome, event }) =>
        outcome === "committed" && event.kind === "AttachmentAdded",
    );
    if (!added) throw new Error("Upload left no AttachmentAdded event");
    return {
      reads,
      added_at: image.added_at,
      updated_at: reply.task.updated_at,
      occurred_at: added.event.occurred_at,
    };
  });
}

if (mode === "read-order") {
  console.log(JSON.stringify(await readOrdering()));
  process.exit(0);
}

if (mode === "upload-instant") {
  console.log(JSON.stringify(await uploadInstant()));
  process.exit(0);
}

const result = await (mode === "publication"
  ? useStore(publication)
  : rollback());
const reopened = await useStore(async (store) => {
  const authority = createAuthority(store);
  const access = { profile, credential: result };
  const first = authority.showTask(access, taskId);
  const second = authority.showTask(access, other);
  assert.equal(first.kind, "read");
  assert.equal(second.kind, "read");
  if (first.kind !== "read" || second.kind !== "read")
    throw new Error("Missing reopened read cut");
  const getTask = (read: typeof first) => {
    if (!read.value) throw new Error("Missing reopened Task");
    return read.value;
  };
  const rootTask = getTask(first);
  const secondTask = getTask(second);
  const history = authority.taskHistory(access, taskId);
  if (history.kind !== "read") throw new Error("Missing reopened History");
  const files = rootTask.attachments?.flatMap((attachment) => {
    if (attachment.kind !== "image") return [];
    assert.ok(existsSync(attachment.path));
    const read = authority.attachmentImage(access, taskId, attachment.id);
    assert.equal(read.kind, "read");
    if (read.kind !== "read") throw new Error("Missing authorized image");
    assert.deepEqual(read.value, { kind: "image", image: { mime_type, data } });
    return [attachment.label ?? null];
  });
  return {
    marker: first.marker,
    firstVersion: rootTask.version,
    secondVersion: secondTask.version,
    links: rootTask.attachments?.flatMap((attachment) =>
      attachment.kind === "link" ? [attachment.url] : [],
    ),
    images: files,
    history: history.value.map(({ outcome, event }) => [outcome, event.kind]),
  };
});

console.log(JSON.stringify({ engine, reopened }));
