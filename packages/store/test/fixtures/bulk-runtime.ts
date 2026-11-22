import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Instant, ProfileId, TaskId, Version } from "@todo/domain";
import { Effect } from "effect";
import {
  createAuthority,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  openStore,
  type Store,
} from "../../src/index.ts";
import { createOwnerSnapshot } from "../../src/sqlite/owner-snapshot.ts";
import { withWriter } from "../../src/sqlite/store.ts";

const [mode, path] = process.argv.slice(2);
assert.ok(path);
const database = path;
const engine = loadPackagedEngine();
const work = ProfileId.make("work");
const empty = ProfileId.make("empty");
const id = TaskId.make("task");
const passphrase = "bulk fixture passphrase";
const now = () => Date.parse("2026-11-21T15:00:00.000Z");
const occurredAt = Instant.make(new Date(now()).toISOString());
const one = Version.make(1);
const two = Version.make(2);
const snapshots = join(dirname(database), "snapshots");
const withStore = <A>(run: (store: Store) => Promise<A>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path: database, walByteLimit: 8 * 1024 * 1024 }),
        (store) => Effect.promise(() => run(store)),
      ),
    ),
  );
const cut = (store: Store) =>
  store.readCut((lease) =>
    lease.all(
      "SELECT seq, actor, profile, outcome, reason, event FROM op_log ORDER BY seq",
    ),
  );
const raw = <A>(file: string, use: (db: Database) => A) => {
  const db = new Database(file, { strict: true });
  try {
    return use(db);
  } finally {
    db.close(true);
  }
};

const setup = await withStore(async (store) => {
  await initializeOwnerAndProfile(store, { profile: work, passphrase });
  await initializeOwnerAndProfile(store, { profile: empty });
  const authority = createAuthority(store, { now });
  const session = await authority.signIn(passphrase);
  assert.equal(session.kind, "issued");
  const access = { profile: work, credential: session.issued.credential };
  const result = await authority.append({
    ...access,
    occurredAt,
    generation: 1,
    command: {
      kind: "CreateTask",
      id,
      title: "Before",
      external_id: "external",
    },
  });
  assert.equal(result.kind, "Committed");
  return { access, actor: session.issued.id };
});

if (mode === "snapshot") {
  const result = await withStore(async (store) => {
    const authority = createAuthority(store, { now });
    const wakes: number[] = [];
    const wake = () => {
      wakes.push(cut(store).marker.seq);
    };
    const stale = await authority.appendBatchEdit(
      setup.access,
      {
        changes: { priority: "P2" },
        items: [{ task_id: id, from_version: two }],
      },
      undefined,
      wake,
    );
    assert.equal(stale.kind, "batch");
    const before = cut(store);
    const change = {
      file_name: "fixture.json",
      items: [{ external_id: "external", title: "After" }],
    };
    const preview = await authority.appendImport(
      setup.access,
      { ...change, dry_run: true },
      undefined,
      wake,
    );
    assert.equal(preview.kind, "import");
    assert.deepEqual(cut(store), before);
    assert.throws(() => readdirSync(snapshots), { code: "ENOENT" });
    const applied = await authority.appendImport(
      setup.access,
      change,
      undefined,
      wake,
    );
    assert.equal(applied.kind, "import");
    const files = readdirSync(snapshots);
    const name = files.find((file) => file.endsWith(".json"));
    assert.ok(name);
    const manifest = JSON.parse(readFileSync(join(snapshots, name), "utf8"));
    const copy = raw(manifest.path, (db) => ({
      facts: db
        .query("SELECT seq, outcome, reason FROM op_log ORDER BY seq")
        .all(),
      task: db
        .query(
          "SELECT json_extract(payload, '$.title') AS title, version FROM tasks",
        )
        .get(),
    }));
    const digest = createHash("sha256")
      .update(readFileSync(manifest.path))
      .digest("hex");
    const after = cut(store);
    assert.equal(manifest.sha256, digest);
    assert.equal(manifest.size, statSync(manifest.path).size);
    return {
      wakes,
      size: files.length,
      modes: files.map((file) => statSync(join(snapshots, file)).mode & 0o777),
      copy,
      manifest: {
        seq: manifest.seq,
        reason: manifest.reason,
        schema: manifest.schema_version,
        counts: manifest.task_counts,
      },
      before: before.marker.seq,
      after: after.marker.seq,
      position: applied.position,
    };
  });
  console.log(JSON.stringify({ engine: engine.version, ...result }));
} else if (mode === "rollback") {
  raw(database, (db) =>
    db.exec(`
    CREATE TRIGGER fail_second_link BEFORE INSERT ON op_log
    WHEN json_extract(NEW.event, '$.kind') = 'AttachmentAdded'
      AND json_extract(NEW.event, '$.after.attachments[1].url') = 'https://example.invalid/two'
    BEGIN SELECT RAISE(ABORT, 'deliberate late link failure'); END;
  `),
  );
  const result = await withStore(async (store) => {
    const authority = createAuthority(store, { now });
    const before = cut(store);
    const wakes: number[] = [];
    const links = ["one", "two"].map((suffix) => ({
      kind: "link",
      url: `https://example.invalid/${suffix}`,
    }));
    await assert.rejects(
      authority.appendImport(
        setup.access,
        {
          items: [
            { external_id: "external", title: "After", attachments: links },
          ],
        },
        undefined,
        () => {
          wakes.push(cut(store).marker.seq);
        },
      ),
      /deliberate late link failure/,
    );
    assert.deepEqual(cut(store), before);
    const result = authority.showTask(setup.access, id);
    assert.equal(result.kind, "read");
    return {
      wakes,
      cut: before.marker.seq,
      title: result.value?.title,
      version: result.value?.version,
      attachments: result.value?.attachments ?? [],
    };
  });
  console.log(JSON.stringify(result));
} else if (mode === "snapshot-failure") {
  const result = await withStore(async (store) => {
    const before = cut(store);
    let manifestBlocker = "";
    assert.throws(
      () =>
        createOwnerSnapshot(
          {
            ...store,
            copySnapshot(destination) {
              store.copySnapshot(destination);
              manifestBlocker = destination.replace(
                /\.sqlite\.tmp$/u,
                ".json.tmp",
              );
              mkdirSync(manifestBlocker, { mode: 0o700 });
            },
          },
          "before import request",
          now,
        ),
      { code: "EEXIST" },
    );
    assert.deepEqual(readdirSync(snapshots), [
      manifestBlocker.split("/").at(-1),
    ]);
    assert.deepEqual(cut(store), before);
    return {
      cut: before.marker.seq,
      contentFiles: readdirSync(snapshots).filter((file) =>
        statSync(join(snapshots, file)).isFile(),
      ),
    };
  });
  console.log(JSON.stringify(result));
} else if (mode === "tombstone") {
  const result = await withStore(async (store) => {
    const authority = createAuthority(store, { now });
    const access = { ...setup.access, profile: empty };
    const admitted = authority.authorizeProfile(access);
    assert.equal(admitted.kind, "read");
    withWriter(store, (writer) =>
      writer.run(
        `INSERT INTO op_log(actor, profile, entity_version, event, outcome)
      VALUES (?, ?, 1, ?, 'committed')`,
        setup.actor,
        empty,
        JSON.stringify({
          kind: "ProfileDeleted",
          entity_version: 1,
          occurred_at: occurredAt,
          profile: admitted.profile,
          access_token_ids: [],
        }),
      ),
    );
    const before = cut(store);
    const batch = {
      changes: { priority: "P2" as const },
      items: [{ task_id: id, from_version: one }],
    };
    const outcomes: string[] = [];
    for (const dry_run of [true, false]) {
      outcomes.push(
        (await authority.appendBatchEdit(access, { ...batch, dry_run })).kind,
      );
      for (const items of [[], [{ external_id: "external", title: "After" }]])
        outcomes.push(
          (await authority.appendImport(access, { items, dry_run })).kind,
        );
    }
    assert.throws(() => readdirSync(snapshots), { code: "ENOENT" });
    const after = cut(store);
    const rows = after.value.slice(before.value.length);
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.ok(row && typeof row === "object");
    assert.deepEqual(row, {
      actor: setup.actor,
      profile: empty,
      seq: 5,
      outcome: "rejected",
      reason: "auth",
      event: JSON.stringify({
        kind: "AuthAttemptRejected",
        entity_version: 1,
        action: "authenticate",
        code: "auth",
        detail: "profile_deleted",
        occurred_at: occurredAt,
      }),
    });
    return { from: before.marker.seq, to: after.marker.seq, outcomes };
  });
  console.log(JSON.stringify(result));
} else throw new Error("Expected a bulk proof mode");
