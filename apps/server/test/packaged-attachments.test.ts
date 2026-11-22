import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { AttachManyReport, TaskRead } from "@todo/contract";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const profile = "/profiles/default";
const tasks = `${profile}/tasks`;
const batch = `${profile}/attachments/batch`;
const missing = "00000000-0000-4000-8000-000000000001";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const note = { kind: "link", url: "mailto:docs@example.invalid" };
const imagePayload = { mime_type: "image/png", data: png };
const decodeBatch = Schema.decodeUnknownSync(AttachManyReport, {
  onExcessProperty: "error",
});
const decodeTasks = Schema.decodeUnknownSync(Schema.Array(TaskRead));
const at = (id: string) => `${tasks}/${id}`;
const target = (id: string) => `${at(id)}/attachments`;
const hex = (value: string) => Buffer.from(value, "utf8").toString("hex");

async function withServer(
  run: (
    http: ReturnType<typeof caller>,
    home: string,
    root: string,
  ) => Promise<void>,
  storage: "default" | "override" | "alias" = "default",
) {
  const home = createScratchDirectory("m61-http-");
  const parent = join(home.path, storage === "alias" ? "alias" : ".todo");
  const database = join(parent, "todo.db");
  if (storage === "alias") {
    const actual = join(home.path, "actual");
    mkdirSync(actual, { mode: 0o700 });
    symlinkSync(actual, parent, "dir");
  }
  const root =
    storage === "override"
      ? join(home.path, "private-images")
      : join(parent, "attachments");
  const server = launchServer(binary, home.path, {
    TODO_DB: database,
    ...(storage === "override" ? { TODO_ATTACHMENT_ROOT: root } : {}),
  });
  try {
    const http = caller((await server.ready).port);
    const passphrase = randomBytes(24).toString("base64url");
    const socket = `${database}.sock`;
    await provision(socket, { kind: "init", profile: "default", passphrase });
    await provision(socket, { kind: "init", profile: "foreign" });
    await http.login(passphrase);
    await run(http, home.path, root);
  } finally {
    try {
      expect((await server.stop()).stderr).toBe("");
    } finally {
      home.remove();
    }
  }
}

function fileTree(root: string) {
  if (!existsSync(root)) return null;
  return [
    "",
    ...readdirSync(root, { recursive: true, encoding: "utf8" }).sort(),
  ].map((file) => {
    const path = join(root, file);
    const { ino, mtimeNs, size } = lstatSync(path, { bigint: true });
    return [file, ino, mtimeNs, size];
  });
}

describe.skipIf(!binary)("packaged Attachment HTTP", () => {
  it("records single changes, serves only current managed images, and keeps bytes for recovery", async () => {
    await withServer(async (http, home, root) => {
      const task = await http.write("POST", tasks, {
        title: "Attachment fixture",
      });
      const base = target(task.id);
      const absentFile = join(home, "missing.txt");
      const file = await http.write("POST", base, {
        from_version: 1,
        location: { kind: "file", path: absentFile },
        label: "Draft",
        name: "Notes",
      });
      const entry = file.attachments?.[0];
      if (!entry) throw new Error("Missing file reference");
      expect(file.version).toBe(2);
      expect(entry).toEqual({
        kind: "file",
        path: absentFile,
        id: entry.id,
        label: "Draft",
        name: "Notes",
        added_at: file.updated_at,
      });
      const label = await http.write("POST", `${base}/label`, {
        from_version: 2,
        attachment_id: entry.id,
        label: "Reviewed",
      });
      expect(label.version).toBe(3);
      expect(label.attachments).toEqual([{ ...entry, label: "Reviewed" }]);
      const clear = await http.write("POST", `${base}/label`, {
        from_version: 3,
        attachment_id: entry.id,
        label: null,
      });
      const { label: _label, ...unlabeled } = entry;
      expect(clear.attachments).toEqual([unlabeled]);
      expect(
        (
          await http.call("POST", `${base}/detach`, 409, {
            payload: { from_version: 3, attachment_id: missing },
          })
        ).body,
      ).toMatchObject({ _tag: "Conflict", latest: { version: 4 } });
      expect(
        (
          await http.call("POST", `${base}/detach`, 404, {
            payload: { from_version: 4, attachment_id: missing },
          })
        ).body,
      ).toMatchObject({
        _tag: "NotFound",
        message:
          "Attachment not found; read the Task and use a current Attachment id.",
      });
      for (const input of [
        { ...imagePayload, mime_type: "image/jpeg" },
        { ...imagePayload, data: png.slice(0, -1) },
      ]) {
        expect(
          (
            await http.call("POST", `${base}/upload`, 422, {
              payload: { ...input, from_version: 1 },
            })
          ).body,
        ).toMatchObject({ _tag: "InvalidTask", message: "validation" });
      }
      expect(existsSync(root)).toBe(false);
      const upload = await http.write("POST", `${base}/upload`, {
        ...imagePayload,
        from_version: 4,
        label: "Preview",
        name: "original.png",
      });
      const image = upload.attachments?.[1];
      if (image?.kind !== "image") throw new Error("Missing managed image");
      expect(upload.version).toBe(5);
      expect(image).toMatchObject({
        path: join(root, hex("default"), hex(task.id), `${hex(image.id)}.png`),
        byte_size: 68,
        label: "Preview",
        name: "original.png",
      });
      expect(
        [
          lstatSync(root).mode,
          lstatSync(dirname(image.path)).mode,
          lstatSync(image.path).mode,
        ].map((mode) => mode & 0o777),
      ).toEqual([0o700, 0o700, 0o600]);
      const before = fileTree(root);
      await http.call("POST", `${base}/upload`, 409, {
        payload: { ...imagePayload, from_version: 4 },
      });
      expect(fileTree(root)).toEqual(before);
      const imagePath = `${base}/${image.id}/image`;
      const reader = (await http.token("Reader", "default", "read-only"))
        .credential;
      const foreign = (await http.token("Foreign", "foreign", "read-only"))
        .credential;
      expect(
        (await http.call("GET", imagePath, 200, { authorization: reader }))
          .body,
      ).toEqual(imagePayload);
      const backup = `${image.path}.fixture`;
      renameSync(image.path, backup);
      symlinkSync(backup, image.path);
      await http.call("GET", imagePath, 404, { authorization: reader });
      unlinkSync(image.path);
      renameSync(backup, image.path);
      await http.call("GET", imagePath, 403, { authorization: foreign });
      await http.call("GET", `${base}/${entry.id}/image`, 404);

      const removed = await http.write("POST", `${base}/detach`, {
        from_version: 5,
        attachment_id: image.id,
      });
      expect(removed).toMatchObject({ version: 6, attachments: [unlabeled] });
      await http.call("GET", imagePath, 404);
      expect(readFileSync(image.path).toString("base64")).toBe(png);
      expect(
        (await http.call("GET", `${at(task.id)}/history`, 200)).body,
      ).toMatchObject([
        { event: { kind: "TaskCreated" } },
        {
          from_version: 1,
          to_version: 2,
          event: { kind: "AttachmentAdded", after: { row_version: 2 } },
        },
        {
          from_version: 2,
          to_version: 3,
          event: {
            kind: "TaskEdited",
            series_before: null,
            series_after: null,
          },
        },
        { from_version: 3, to_version: 4, event: { kind: "TaskEdited" } },
        {
          from_version: 3,
          reason: "conflict",
          event: { attempted_kind: "AttachmentRemoved" },
        },
        {
          from_version: 4,
          reason: "attachment_not_found",
          event: { attempted_kind: "AttachmentRemoved" },
        },
        {
          from_version: 1,
          reason: "validation",
          event: {
            violations: [
              {
                received: {
                  input: { mime_type: "image/jpeg", encoded_length: 92 },
                },
              },
            ],
          },
        },
        { reason: "validation" },
        { from_version: 4, to_version: 5, event: { kind: "AttachmentAdded" } },
        { from_version: 4, reason: "conflict" },
        {
          from_version: 5,
          to_version: 6,
          event: { kind: "AttachmentRemoved" },
        },
      ]);
    }, "override");
  }, 15_000);

  it("publishes the configured lexical database parent's Attachment path", async () => {
    await withServer(async (http, home, root) => {
      const task = await http.write("POST", tasks, {
        title: "Aliased database root",
      });
      const result = await http.write("POST", `${target(task.id)}/upload`, {
        ...imagePayload,
        from_version: 1,
      });
      const image = result.attachments?.[0];
      if (image?.kind !== "image") throw new Error("Missing Attachment image");
      const tail = join(hex("default"), hex(task.id), `${hex(image.id)}.png`);
      expect(image.path).toBe(join(root, tail));
      expect(
        readFileSync(join(home, "actual", "attachments", tail)).toString(
          "base64",
        ),
      ).toBe(png);
      expect(
        (await http.call("GET", `${target(task.id)}/${image.id}/image`, 200))
          .body,
      ).toEqual(imagePayload);
    }, "alias");
  }, 15_000);

  it("bounds decoded bytes, keeps them on Delete, and excludes Attachments from future Occurrences", async () => {
    await withServer(async (http, home, root) => {
      const bytes = Buffer.alloc(20 * 1024 * 1024 + 1);
      Buffer.from(png, "base64").copy(bytes);
      const task = await http.write("POST", tasks, { title: "Large image" });
      const upload = `${target(task.id)}/upload`;
      await http.call("POST", upload, 422, {
        payload: {
          mime_type: "image/png",
          data: bytes.toString("base64"),
          from_version: 1,
        },
      });
      expect(existsSync(root)).toBe(false);
      const written = await http.write("POST", upload, {
        mime_type: "image/png",
        data: bytes.subarray(0, -1).toString("base64"),
        from_version: 1,
      });
      const image = written.attachments?.[0];
      if (image?.kind !== "image") throw new Error("Missing bounded image");
      expect(image.byte_size).toBe(20_971_520);
      expect(lstatSync(image.path).size).toBe(20_971_520);
      await http.write("DELETE", `${at(task.id)}?from_version=2`);
      await http.call("GET", `${target(task.id)}/${image.id}/image`, 404);
      expect(lstatSync(image.path).size).toBe(20_971_520);

      const local = join(home, "external.png");
      writeFileSync(local, Buffer.from(png, "base64"), { mode: 0o600 });
      const series = await http.write("POST", `${profile}/series`, {
        task: {
          title: "Attached first Occurrence",
          attachments: [{ kind: "image", path: local }],
        },
        recurrence: {
          dtstart: { kind: "date", date: "2026-11-20" },
          rrule: "FREQ=DAILY;COUNT=2",
          exdate: [],
        },
      });
      const external = series.attachments?.[0];
      if (external?.kind !== "image")
        throw new Error("Missing initial reference");
      expect(external.path).toBe(local);
      await http.call("GET", `${target(series.id)}/${external.id}/image`, 404);
      await http.write("POST", `${at(series.id)}/transition`, {
        action: "complete",
        from_version: 1,
      });
      const occurrences = decodeTasks(
        (await http.call("GET", tasks, 200)).body,
      );
      expect(occurrences).toHaveLength(2);
      expect(occurrences.find(({ id }) => id === series.id)).toMatchObject({
        id: series.id,
        version: 2,
        status: "done",
        attachments: [external],
      });
      const successor = occurrences.find(({ id }) => id !== series.id);
      expect(successor).toMatchObject({
        occurrence: { date: "2026-11-21" },
        version: 1,
      });
      expect(successor?.attachments).toBeUndefined();
    });
  }, 20_000);

  it("rolls back preview and invalid groups and publishes only the last batch commit", async () => {
    await withServer(async (http, home) => {
      const a = await http.write("POST", tasks, { title: "Two references" });
      const b = await http.write("POST", tasks, { title: "Independent Task" });
      const path = join(home, "benign.txt");
      writeFileSync(path, "Scratch text\n", { mode: 0o600 });
      const items = [
        {
          task_id: a.id,
          from_version: 1,
          attachments: [note, note, { kind: "file", path }],
        },
        {
          task_id: b.id,
          from_version: 1,
          attachments: [note, { kind: "file", path: `${path}.missing` }],
        },
        {
          task_id: b.id,
          from_version: 1,
          attachments: [{ kind: "link", url: "t3-thread://local/fixture" }],
        },
        { task_id: a.id, from_version: 3, attachments: [note] },
        { task_id: a.id, from_version: 1, attachments: [note] },
        { task_id: missing, from_version: 1, attachments: [note] },
        { task_id: a.id, from_version: 3, attachments: [] },
      ];
      const history = (id: string) =>
        http.call("GET", `${at(id)}/history`, 200);
      const before = (await history(a.id)).content;
      const preview = decodeBatch(
        (
          await http.call("POST", batch, 200, {
            payload: { items, dry_run: true },
          })
        ).body,
      );
      expect(preview.operation_position).toBeUndefined();
      expect((await history(a.id)).content).toBe(before);
      const apply = decodeBatch(
        (await http.call("POST", batch, 200, { payload: { items } })).body,
      );
      expect(apply.items).toEqual(preview.items);
      expect(apply.totals).toEqual({ attached: 2, unchanged: 1, rejected: 4 });
      expect(
        apply.items.map(({ outcome, attached, current_version, error }) => [
          outcome,
          attached,
          current_version,
          error?.code ?? null,
        ]),
      ).toEqual([
        ["attached", 2, 3, null],
        ["rejected", 0, 1, "invalid_args"],
        ["attached", 1, 2, null],
        ["unchanged", 0, 3, null],
        ["rejected", 0, 3, "occ_conflict"],
        ["rejected", 0, null, "not_found"],
        ["rejected", 0, 3, "invalid_args"],
      ]);
      expect(apply.operation_position).toEqual({
        generation: "initial",
        seq: 8,
      });
      expect((await history(a.id)).body).toMatchObject([
        { seq: 3, event: { kind: "TaskCreated" } },
        {
          seq: 5,
          from_version: 1,
          to_version: 2,
          event: { kind: "AttachmentAdded" },
        },
        {
          seq: 6,
          from_version: 2,
          to_version: 3,
          event: { kind: "AttachmentAdded" },
        },
        { seq: 9, reason: "conflict" },
        { seq: 11, reason: "validation" },
      ]);
      expect((await history(b.id)).body).toMatchObject([
        { seq: 4, event: { kind: "TaskCreated" } },
        { seq: 7, reason: "validation" },
        {
          seq: 8,
          from_version: 1,
          to_version: 2,
          event: { kind: "AttachmentAdded" },
        },
      ]);
    });
  }, 15_000);

  it("classifies every authorized absent Profile request before History or managed IO", async () => {
    await withServer(async (http, _home, root) => {
      const task = await http.write("POST", tasks, {
        title: "Present Profile",
      });
      const original = await http.write("POST", `${target(task.id)}/upload`, {
        ...imagePayload,
        from_version: 1,
      });
      const before = fileTree(root);
      expect(before).toHaveLength(4);
      const path = `/profiles/never-present/tasks/${task.id}/attachments`;
      const absentBatch = "/profiles/never-present/attachments/batch";
      const groups = {
        items: [{ task_id: task.id, from_version: 1, attachments: [note] }],
      };
      const internal = {
        _tag: "InternalError",
        message: "Storage operation failed",
        exit_code: 1,
        exit_meaning: "runtime failure",
      };
      const notFound = {
        _tag: "NotFound",
        message: "Task not found",
        exit_code: 3,
        exit_meaning: "not found or auth missing",
      };
      const calls = [
        ["POST", path, 500, { from_version: 1, location: note }, internal],
        [
          "POST",
          `${path}/detach`,
          500,
          { from_version: 1, attachment_id: missing },
          internal,
        ],
        [
          "POST",
          `${path}/label`,
          500,
          { from_version: 1, attachment_id: missing, label: null },
          internal,
        ],
        [
          "POST",
          `${path}/upload`,
          404,
          { from_version: 1, ...imagePayload },
          notFound,
        ],
        [
          "GET",
          `${path}/${original.attachments?.[0]?.id}/image`,
          404,
          undefined,
          notFound,
        ],
        ["POST", absentBatch, 500, groups, internal],
        ["POST", absentBatch, 500, { ...groups, dry_run: true }, internal],
        ["POST", absentBatch, 500, { items: [{}] }, internal],
        ["POST", path, 500, { from_version: 1 }, internal],
        ["POST", `${path}/upload`, 500, { from_version: 1 }, internal],
      ] as const;
      let seq = original.operation_position?.seq;
      expect(seq).toBe(4);
      for (const [method, path, status, payload, expected] of calls) {
        expect(
          (await http.call(method, path, status, { payload })).body,
        ).toEqual(expected);
        expect(fileTree(root)).toEqual(before);
        const anchor = await http.write("POST", tasks, {
          title: `Position anchor ${seq}`,
        });
        seq = (seq ?? 0) + 1;
        expect(anchor.operation_position).toEqual({
          generation: "initial",
          seq,
        });
      }
      for (const dry_run of [false, true]) {
        const reply = decodeBatch(
          (
            await http.call("POST", absentBatch, 200, {
              payload: { items: [], dry_run },
            })
          ).body,
        );
        expect(reply).toMatchObject({
          items: [],
          totals: { attached: 0, unchanged: 0, rejected: 0 },
          dry_run,
        });
        expect(reply.operation_position).toBeUndefined();
        expect(fileTree(root)).toEqual(before);
      }
    });
  }, 15_000);
});
