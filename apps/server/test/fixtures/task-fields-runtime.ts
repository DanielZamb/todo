import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  CreateTask,
  DeleteTask,
  EditTask,
  TransitionTask,
} from "@todo/contract";
import { ProjectId, TagId, TaskId, Version } from "@todo/domain";
import { Schema } from "effect";
import {
  caller,
  committed,
  engine,
  graphSpans,
  initialize,
  path,
  personal,
  raw,
  read,
  reply,
  runName,
  useStore,
  wakes,
} from "./task-fields-store.ts";

const strict = { onExcessProperty: "error" } as const;
const create = Schema.decodeUnknownSync(CreateTask, strict);
const edit = Schema.decodeUnknownSync(EditTask, strict);
const transition = Schema.decodeUnknownSync(TransitionTask, strict);
const deletion = Schema.decodeUnknownSync(DeleteTask, strict);
const id = Schema.decodeUnknownSync(TaskId);
const version = Schema.decodeUnknownSync(Version)(1);
const tag = Schema.decodeUnknownSync(TagId);
const project = Schema.decodeUnknownSync(ProjectId);

async function fields() {
  return useStore(async (store) => {
    const call = caller(store);
    const a = await call.create(
      "A",
      create({
        title: "  Literal title  ",
        description: "A description",
        priority: "P1",
        scheduled_at: { kind: "date", date: "2026-11-21" },
        due_at: {
          kind: "instant",
          utc: "2026-11-21T10:45:40Z",
          time_zone: "America/Bogota",
        },
        energy: 4,
        estimate_min: 35,
        source: "agent",
        project_name: " Launch ",
        tag_names: ["Photo, NEWS", "photo"],
      }),
    );
    const before = committed(a);
    const [firstTag] = before.tags;
    if (!firstTag || !before.project_id)
      throw new Error("Expected initial metadata");
    const b = await call.create(
      "B",
      create({
        title: "B",
        project_id: before.project_id,
        project_name: "",
        tags: [firstTag, firstTag],
        tag_names: [" NEWS, Gamma, ,"],
      }),
    );
    const named = await call.edit(
      "A",
      edit({
        from_version: 1,
        changes: {
          title: "Edited",
          description: null,
          priority: "P4",
          scheduled_at: null,
          due_at: null,
          energy: null,
          estimate_min: null,
          source: "import",
          project_name: "launch",
          tag_names: ["GAMMA"],
        },
      }),
    );
    const cleared = await call.edit(
      "A",
      edit({
        from_version: 2,
        changes: { project_name: "", tags: [] },
      }),
    );
    const assigned = await call.edit(
      "A",
      edit({
        from_version: 3,
        changes: {
          project_id: before.project_id,
          project_name: "Ignored name",
          tags: [firstTag],
        },
      }),
    );
    const nullId = await call.edit(
      "A",
      edit({
        from_version: 4,
        changes: { project_id: null, project_name: " Launch ", tag_names: [] },
      }),
    );
    const completed = await call.transition(
      "A",
      transition({ from_version: 5, action: "complete" }),
    );
    const reopened = await call.transition(
      "A",
      transition({ from_version: 6, action: "reopen" }),
    );
    const cancelled = await call.transition(
      "A",
      transition({ from_version: 7, action: "cancel" }),
    );
    const deleted = await call.delete(
      "A",
      deletion({ from_version: 8, dry_run: false }),
    );
    return [
      a,
      b,
      named,
      cleared,
      assigned,
      nullId,
      completed,
      reopened,
      cancelled,
      deleted,
    ].map(reply);
  });
}

async function external() {
  return useStore(async (store) => {
    const call = caller(store);
    const [accepted, competing] = await Promise.all([
      call.create(
        "A",
        create({
          title: "A",
          external_id: "shared",
          project_name: "Winner",
          tag_names: ["common"],
        }),
      ),
      call.create(
        "B",
        create({
          title: "B",
          external_id: "shared",
          project_name: "Loser",
          tag_names: ["orphan"],
        }),
      ),
    ]);
    const sameName = await call.create(
      "C",
      create({ title: "C", project_name: "Winner", tag_names: ["common"] }),
    );
    const sibling = await caller(store, personal).create(
      "P",
      create({
        title: "P",
        external_id: "shared",
        project_name: "Winner",
        tag_names: ["common"],
      }),
    );
    const duplicateEdit = await call.edit(
      "C",
      edit({
        from_version: 1,
        changes: {
          title: "Must stay C",
          external_id: "shared",
          project_name: "Unused",
          tag_names: ["unused"],
        },
      }),
    );
    const preserve = await call.edit(
      "A",
      edit({ from_version: 1, changes: { title: "A edited" } }),
    );
    const clear = await call.edit(
      "A",
      edit({ from_version: 2, changes: { external_id: null } }),
    );
    const claim = await call.edit(
      "C",
      edit({ from_version: 1, changes: { external_id: "shared" } }),
    );
    const keepOwn = await call.edit(
      "C",
      edit({ from_version: 2, changes: { external_id: "shared" } }),
    );
    const removed = await call.delete("C", deletion({ from_version: 3 }));
    const tombstoneExternal = await call.create(
      "E",
      create({ title: "E", external_id: "shared" }),
    );
    const tombstoneId = await caller(store, personal).create(
      "C",
      create({ title: "different Profile", external_id: null }),
    );
    const [localTag] = committed(accepted).tags;
    if (!localTag) throw new Error("Missing accepted Tag");
    const tombstoneExternalEdit = await call.edit(
      "A",
      edit({ from_version: 3, changes: { external_id: "shared" } }),
    );
    const duplicateTagsExternal = await call.edit(
      "A",
      edit({
        from_version: 3,
        changes: { external_id: "shared", tags: [localTag, localTag] },
      }),
    );
    const unknownDefinition = await call.create(
      "mixed",
      create({ title: "mixed", project_id: "unknown", external_id: "shared" }),
    );
    const manyTagNames = Array.from({ length: 51 }, (_, i) => `a${i},b${i}`);
    const collidingTagGrowth = await call.create(
      "A",
      create({ title: "mixed", tag_names: manyTagNames }),
    );
    const externalAndGrowth = await call.create(
      "growth",
      create({
        title: "mixed",
        tag_names: manyTagNames,
        external_id: "shared",
      }),
    );
    return {
      accepted: reply(accepted),
      competing: reply(competing),
      sameName: reply(sameName),
      sibling: reply(sibling),
      duplicateEdit: reply(duplicateEdit),
      preserve: reply(preserve),
      clear: reply(clear),
      claim: reply(claim),
      keepOwn: reply(keepOwn),
      removed: reply(removed),
      tombstoneExternal: reply(tombstoneExternal),
      tombstoneId: reply(tombstoneId),
      tombstoneExternalEdit: reply(tombstoneExternalEdit),
      duplicateTagsExternal: reply(duplicateTagsExternal),
      unknownDefinition: reply(unknownDefinition),
      collidingTagGrowth: reply(collidingTagGrowth),
      externalAndGrowth: reply(externalAndGrowth),
    };
  });
}

async function metadataRefusals() {
  return useStore(async (store) => {
    const call = caller(store);
    const foreign = committed(
      await caller(store, personal).create(
        "P",
        create({
          title: "Foreign",
          project_name: "Scoped",
          tag_names: ["scoped"],
        }),
      ),
    );
    const local = committed(
      await call.create(
        "A",
        create({ title: "A", project_name: "Scoped", tag_names: ["scoped"] }),
      ),
    );
    const scopedTag = tag(foreign.tags[0]);
    const localTag = tag(local.tags[0]);
    const unknownProject = await call.create(
      "B",
      create({ title: "B", project_id: "missing", tag_names: ["orphan"] }),
    );
    const foreignProject = await call.edit(
      "A",
      edit({
        from_version: 1,
        changes: {
          project_id: foreign.project_id,
          project_name: "Fallback",
          tag_names: ["unused"],
        },
      }),
    );
    const foreignTag = await call.create(
      "C",
      create({
        title: "C",
        project_name: "Orphan",
        tags: [scopedTag],
        tag_names: ["unused"],
      }),
    );
    const duplicateIds = await call.edit(
      "A",
      edit({ from_version: 1, changes: { tags: [localTag, localTag] } }),
    );
    const expanded = await call.create(
      "expanded",
      create({
        title: "Expanded",
        tag_names: Array.from({ length: 51 }, (_, i) => `a${i},b${i}`),
      }),
    );
    const stableUUID = crypto.randomUUID;
    function forceUUID(uuid: string) {
      Reflect.set(crypto, "randomUUID", () => uuid);
    }
    let projectCollision: ReturnType<typeof reply>;
    let tagCollision: ReturnType<typeof reply>;
    let editCollision: ReturnType<typeof reply>;
    try {
      forceUUID(project(local.project_id));
      projectCollision = reply(
        await call.create(
          "D",
          create({ title: "D", project_name: "ID collision" }),
        ),
      );
      editCollision = reply(
        await call.edit(
          "A",
          edit({ from_version: 1, changes: { project_name: "ID collision" } }),
        ),
      );
      forceUUID(scopedTag);
      tagCollision = reply(
        await call.create(
          "E",
          create({ title: "E", tag_names: ["different definition"] }),
        ),
      );
    } finally {
      Reflect.set(crypto, "randomUUID", stableUUID);
    }
    return {
      unknownProject: reply(unknownProject),
      foreignProject: reply(foreignProject),
      foreignTag: reply(foreignTag),
      duplicateIds: reply(duplicateIds),
      expanded: reply(expanded),
      projectCollision,
      tagCollision,
      editCollision,
    };
  });
}

async function attachments() {
  const scratch = dirname(path);
  const file = join(scratch, "a file:literal.txt");
  const image = join(scratch, "image.png");
  const linkToFile = join(scratch, "reference.txt");
  const directory = join(scratch, "directory");
  const missing = join(scratch, "missing.txt");
  writeFileSync(file, "scratch");
  writeFileSync(image, "an image reference");
  symlinkSync(file, linkToFile);
  mkdirSync(directory);
  return useStore(async (store) => {
    const call = caller(store);
    await call.create("blocker");
    const allKinds = await call.create(
      "all",
      create({
        title: "All references",
        project_name: "Reference",
        attachments: [
          {
            kind: "link",
            url: "mailto:user@example.test",
            label: "mail",
            name: "Alias",
          },
          {
            kind: "link",
            url: "HTTPS://user:pass@example.test/Path",
            label: "literal",
          },
          { kind: "file", path: file, name: "Notes.txt", label: "notes" },
          { kind: "image", path: image, name: "Image.png" },
          { kind: "file", path: linkToFile },
        ],
        depends_on: ["blocker"],
      }),
    );
    const mixed = {
      project_name: "Uncommitted",
      tag_names: ["uncommitted"],
      depends_on: ["blocker"],
    };
    const invalid = await Promise.all([
      call.create(
        "missing",
        create({
          title: "missing",
          ...mixed,
          attachments: [
            { kind: "file", path: file },
            { kind: "image", path: missing },
          ],
        }),
      ),
      call.create(
        "directory",
        create({
          title: "directory",
          ...mixed,
          attachments: [{ kind: "file", path: directory }],
        }),
      ),
      call.create(
        "bad-host",
        create({
          title: "bad host",
          ...mixed,
          attachments: [{ kind: "link", url: "https://" }],
        }),
      ),
      call.create(
        "control",
        create({
          title: "control",
          ...mixed,
          attachments: [{ kind: "link", url: "custom:a\u0001" }],
        }),
      ),
      call.create("relative", {
        title: "relative",
        ...mixed,
        depends_on: [id("blocker")],
        attachments: [{ kind: "file", path: "a file:literal.txt" }],
      }),
    ]);
    const empty = await call.create(
      "empty",
      create({
        title: "empty",
        attachments: [],
        depends_on: [],
        external_id: null,
      }),
    );
    return {
      allKinds: reply(allKinds),
      invalid: invalid.map(reply),
      empty: reply(empty),
      file,
      image,
      linkToFile,
    };
  });
}

async function graph() {
  return useStore(async (store) => {
    const call = caller(store);
    const blockers = Array.from(
      { length: 13 },
      (_, index) => `b${String(index).padStart(2, "0")}`,
    );
    for (const name of blockers) {
      const depends_on = name === "b01" ? ["b00"] : [];
      await call.create(name, create({ title: name, depends_on }));
    }
    await call.create("gone");
    await call.delete("gone", deletion({ from_version: 1 }));
    await caller(store, personal).create("foreign");
    const eight = await call.create(
      "eight",
      create({ title: "eight", depends_on: blockers.slice(0, 8) }),
    );
    const nine = await call.create(
      "nine",
      create({ title: "nine", depends_on: blockers.slice(0, 9).reverse() }),
    );
    const thirteen = await call.create(
      "thirteen",
      create({ title: "thirteen", depends_on: blockers }),
    );
    const above = await call.create("over", {
      title: "over",
      depends_on: [...blockers, "eight"].map((name) => id(name)),
    });
    const duplicate = await call.create("dup", {
      title: "dup",
      depends_on: [id("b00"), id("b00")],
    });
    const mixed = { project_name: "Orphan", tag_names: ["orphan"] };
    const missing = await call.create(
      "missing",
      create({ title: "missing", ...mixed, depends_on: ["b00", "unknown"] }),
    );
    const deleted = await call.create(
      "deleted",
      create({ title: "deleted", ...mixed, depends_on: ["gone"] }),
    );
    const foreign = await call.create(
      "cross",
      create({ title: "foreign", ...mixed, depends_on: ["foreign"] }),
    );
    const self = await call.create(
      "self",
      create({ title: "self", ...mixed, depends_on: ["b00", "self"] }),
    );
    const allocation = await call.create(
      "b00",
      create({ title: "collided", ...mixed, depends_on: ["b00"] }),
    );
    const beforeDelete = read(store).value;
    const preview = await call.delete(
      "b00",
      deletion({ from_version: 1, with_dependencies: true, dry_run: true }),
    );
    if (preview.kind !== "Preview") throw new Error(JSON.stringify(preview));
    const mismatched = await call.delete(
      "b00",
      deletion({
        from_version: 1,
        with_dependencies: true,
        dependency_fingerprint: "0".repeat(64),
      }),
    );
    const confirmed = await call.delete(
      "b00",
      deletion({
        from_version: 1,
        with_dependencies: true,
        dependency_fingerprint: preview.dependency_fingerprint,
      }),
    );
    return {
      eight: reply(eight),
      nine: reply(nine),
      thirteen: reply(thirteen),
      above: reply(above),
      duplicate: reply(duplicate),
      missing: reply(missing),
      deleted: reply(deleted),
      foreign: reply(foreign),
      self: reply(self),
      allocation: reply(allocation),
      preview: reply(preview),
      mismatched: reply(mismatched),
      confirmed: reply(confirmed),
      blockerVersions: beforeDelete.tasks
        .filter((task) => blockers.includes(task.id))
        .map((task) => task.version),
      initialEdges: beforeDelete.dependencies,
    };
  });
}

async function rollback() {
  await useStore(async (store) => {
    await caller(store).create("a");
    await caller(store).create("b");
  });
  raw((db) =>
    db.exec(`
    CREATE TRIGGER fail_second_edge BEFORE INSERT ON task_dependencies
    WHEN NEW.blocker_id = 'b' BEGIN SELECT RAISE(ABORT, 'second edge failed'); END;
    CREATE TRIGGER ignore_task BEFORE INSERT ON tasks
    WHEN NEW.id = 'ignore' BEGIN SELECT RAISE(IGNORE); END;
    CREATE TRIGGER ignore_tag BEFORE INSERT ON tags
    WHEN NEW.name = 'ignored tag' BEGIN SELECT RAISE(IGNORE); END;
  `),
  );
  return useStore(async (store) => {
    const call = caller(store);
    const failedEdge = await call.create(
      "rolled-back",
      create({
        title: "rolled back",
        project_name: "orphan",
        tag_names: ["orphan"],
        external_id: "try-again",
        depends_on: ["a", "b"],
      }),
    );
    const ignoredTask = await call.create(
      "ignore",
      create({
        title: "ignored",
        project_name: "also orphan",
        tag_names: ["also orphan"],
      }),
    );
    const recovered = await call.create(
      "recovered",
      create({ title: "recovered", external_id: "try-again" }),
    );
    const ignoredTag = await call.create(
      "ignored-tag",
      create({
        title: "ignored tag",
        project_name: "discard this Project",
        tag_names: ["ignored tag"],
      }),
    );
    return {
      failedEdge: reply(failedEdge),
      ignoredTask: reply(ignoredTask),
      recovered: reply(recovered),
      ignoredTag: reply(ignoredTag),
    };
  });
}

async function migration() {
  await useStore(async (store) => {
    const call = caller(store);
    await call.create("old");
    await call.create(
      "old-dependent",
      create({ title: "old-dependent", depends_on: ["old"] }),
    );
  });
  raw((db) =>
    db.exec(`
      DROP TABLE credentials;
      DROP TABLE owner;
      DROP INDEX op_log_auth_refusal;
      ALTER TABLE store_state DROP COLUMN public_generation;
      DROP TABLE projects;
      DROP TABLE tags;
      DROP INDEX tasks_external_id;
      DROP INDEX tasks_visible_series;
      DROP TABLE series;
      DROP TABLE purged_tasks;
      DROP TABLE attachment_cleanup;
      DROP TRIGGER op_log_no_update;
      CREATE TRIGGER op_log_no_update BEFORE UPDATE ON op_log
        BEGIN SELECT RAISE(ABORT, 'op_log is append-only'); END;
      ALTER TABLE op_log DROP COLUMN actor_label;
      ALTER TABLE op_log DROP COLUMN actor_kind;
      PRAGMA user_version = 3;
    `),
  );
  const results = await useStore(async (store) => {
    const call = caller(store);
    const changed = await call.edit(
      "old",
      edit({
        from_version: 1,
        changes: { project_name: "new", tag_names: ["new"] },
      }),
    );
    return { changed: reply(changed) };
  });
  const guards = raw(
    (db) =>
      ["projects", "tags"].flatMap((table) =>
        [
          table === "projects"
            ? "INSERT INTO projects VALUES ('bad', 'work', 'bad', 'x', 'x')"
            : "INSERT INTO tags VALUES ('bad', 'work', 'bad')",
          `UPDATE ${table} SET name = 'bad'`,
          `DELETE FROM ${table}`,
        ].map((sql) => {
          try {
            db.run(sql);
            return "allowed";
          } catch (failure) {
            return failure instanceof Error ? failure.message : String(failure);
          }
        }),
      ),
    false,
  );
  const uniqueness = raw((db) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.run(
        "UPDATE tasks SET payload = json_set(payload, '$.external_id', 'scoped') WHERE id = 'old'",
      );
      return [
        "INSERT INTO projects SELECT 'repeat', profile_id, name, created_at, updated_at FROM projects",
        "INSERT INTO tags SELECT 'repeat', profile_id, name FROM tags",
        "UPDATE tasks SET payload = json_set(payload, '$.external_id', 'scoped') WHERE id = 'old-dependent'",
      ].map((sql) => {
        try {
          db.run(sql);
          return "allowed";
        } catch (failure) {
          return failure instanceof Error ? failure.message : String(failure);
        }
      });
    } finally {
      db.exec("ROLLBACK");
    }
  });
  return {
    ...results,
    guards,
    uniqueness,
    schema: raw((db) => db.query("PRAGMA user_version").get()),
  };
}

async function directLimits() {
  return useStore(async (store) => {
    const call = caller(store);
    await call.create("A");
    const tooWideTitle = "x".repeat(1_001);
    const idTooWide = "x".repeat(201);
    const results = await Promise.all([
      call.create("blank", { title: "  " }),
      call.create("large-title", { title: tooWideTitle }),
      call.create("large-desc", {
        title: "large",
        description: "x".repeat(100_001),
      }),
      call.create(idTooWide, { title: "bad id" }),
      call.create("external-blank", { title: "external", external_id: " " }),
      call.create("long-name", {
        title: "long",
        project_name: "x".repeat(201),
      }),
      call.edit("A", { from_version: version, changes: { energy: 6 } }),
      call.edit("A", { from_version: version, changes: { estimate_min: 0 } }),
      call.edit("A", {
        from_version: version,
        changes: { title: "valid forward" },
      }),
      call.edit("A", {
        from_version: version,
        changes: { title: tooWideTitle, project_name: "stale" },
      }),
      caller(store, personal).edit("A", {
        from_version: version,
        changes: { title: tooWideTitle },
      }),
      call.create("ext-long", {
        title: "overlong",
        external_id: "x".repeat(1_001),
      }),
      call.create("long-tag-raw", {
        title: "long",
        tag_names: [" ".repeat(201)],
      }),
      call.create("long-tag-folded", {
        title: "long",
        tag_names: ["İ".repeat(101)],
      }),
      call.create("empty-tag-parts", {
        title: "empty",
        tag_names: [" , ", ""],
      }),
    ]);
    return results.map((result) => ({
      result: reply(result),
      kind: result.kind,
      ...("reason" in result ? { reason: result.reason } : {}),
    }));
  });
}

await initialize();
const run = new Map<string, () => Promise<unknown>>([
  ["fields", fields],
  ["external", external],
  ["metadata", metadataRefusals],
  ["attachments", attachments],
  ["graph", graph],
  ["rollback", rollback],
  ["migration", migration],
  ["limits", directLimits],
]).get(runName ?? "");
if (!run) throw new Error("Expected packaged Task field case");

const results = await run();
const reopened = await useStore((store) => ({
  work: read(store).value,
  personal: read(store, personal).value,
}));
console.log(JSON.stringify({ engine, results, reopened, wakes, graphSpans }));
