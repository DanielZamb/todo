import { AttachmentImage, OperationPosition, Task } from "@todo/contract";
import { Schema } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  AttachmentImageResponse15,
  attachmentImageResponse15,
  renderAttachmentImage,
  UploadAttachmentResponse15,
  uploadAttachmentResponse,
  uploadAttachmentResponse15,
} from "../src/attachment-image-shape.ts";
import { printJson } from "../src/output.ts";
import { extra, objectCount, withExtras } from "./extras.ts";
import { write } from "./projection-fixtures.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

it("drops unexpected fields at every depth when encoding upload-attachment responses", () => {
  expect(objectCount(write)).toBeGreaterThan(3);
  const clean = printJson(
    UploadAttachmentResponse15,
    uploadAttachmentResponse(write),
  );
  const grown = printJson(
    UploadAttachmentResponse15,
    uploadAttachmentResponse(withExtras(write)),
  );
  expect(grown).toBe(clean);
  expect(grown).not.toContain(extra);
});

it("prints the frozen key order with single version and optional operation_position for upload-attachment", () => {
  const rendered = JSON.parse(
    printJson(UploadAttachmentResponse15, uploadAttachmentResponse(write)),
  ) as Record<string, unknown>;
  expect(Object.keys(rendered)).toEqual([
    "generated_at",
    "task",
    "operation_position",
  ]);
  const taskObj = rendered.task as Record<string, unknown>;
  expect(Object.keys(taskObj)).toEqual(["id", "version", "attachments"]);
  expect(taskObj).not.toHaveProperty("row_version");
  expect(taskObj).not.toHaveProperty("entity_version");
  const firstAttachment = (taskObj.attachments as Record<string, unknown>[])[0];
  expect(firstAttachment).toBeDefined();
  expect(firstAttachment).toHaveProperty("exists", false);

  const { operation_position: _pos, ...withoutPosition } = write;
  const compact = JSON.parse(
    printJson(
      UploadAttachmentResponse15,
      uploadAttachmentResponse(withoutPosition),
    ),
  ) as Record<string, unknown>;
  expect(Object.keys(compact)).toEqual(["generated_at", "task"]);
});

it("drops extra contract fields from attachment-image responses across formats", () => {
  const image = Schema.decodeUnknownSync(AttachmentImage)({
    mime_type: "image/png",
    data: "iVBORw0KGgo=",
  });
  const grown = { ...image, [extra]: "must not leak" };
  expect(renderAttachmentImage(grown, 8, "json")).toBe(
    renderAttachmentImage(image, 8, "json"),
  );
  expect(renderAttachmentImage(grown, 8, "md")).toBe(
    renderAttachmentImage(image, 8, "md"),
  );
  expect(renderAttachmentImage(grown, 8, "table")).toBe(
    renderAttachmentImage(image, 8, "table"),
  );
  expect(renderAttachmentImage(image, 8, "json")).not.toContain('"path"');
  expect(renderAttachmentImage(image, 8, "json", "./out.png")).not.toContain(
    '"data"',
  );
  expect(
    JSON.parse(renderAttachmentImage(image, 8, "json", "./out.png")),
  ).toEqual({
    generated_at: "2030-01-01T00:00:00Z",
    mime_type: "image/png",
    path: "./out.png",
    byte_size: 8,
  });
});

it("freezes UploadAttachmentResponse15 and AttachmentImageResponse15 even when contract structs grow", () => {
  const [file, image, link] = Task.fields.attachments.schema.value.members;
  const grownFile = Schema.Struct({
    ...file.fields,
    future_file_tag: Schema.optionalKey(Schema.String),
  });
  const grownImage = Schema.Struct({
    ...image.fields,
    future_width: Schema.optionalKey(Schema.Int),
  });
  const grownLink = Schema.Struct({
    ...link.fields,
    future_title: Schema.optionalKey(Schema.String),
  });
  const grownPos = Schema.Struct({
    ...OperationPosition.fields,
    future_epoch: Schema.optionalKey(Schema.Int),
  });
  const grownUploadSchema = uploadAttachmentResponse15(
    { file: grownFile, image: grownImage, link: grownLink },
    grownPos,
  );
  const uploadPayload = uploadAttachmentResponse(withExtras(write));
  expect(
    JSON.stringify(Schema.encodeUnknownSync(grownUploadSchema)(uploadPayload)),
  ).toBe(
    JSON.stringify(
      Schema.encodeUnknownSync(UploadAttachmentResponse15)(
        uploadAttachmentResponse(write),
      ),
    ),
  );

  const grownImageSchema = attachmentImageResponse15(
    Schema.Struct({
      ...AttachmentImage.fields,
      future_checksum: Schema.optionalKey(Schema.String),
    }),
  ) as unknown as typeof AttachmentImageResponse15;
  const rawImage = {
    generated_at: "2030-01-01T00:00:00Z",
    mime_type: "image/png" as const,
    data: "AAAA",
    future_checksum: "ignore-me",
  };
  expect(Schema.encodeUnknownSync(grownImageSchema)(rawImage)).toEqual(
    Schema.encodeUnknownSync(AttachmentImageResponse15)({
      generated_at: "2030-01-01T00:00:00Z",
      mime_type: "image/png",
      data: "AAAA",
    }),
  );
});
