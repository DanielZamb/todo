import { existsSync } from "node:fs";
import { extname } from "node:path";
import {
  AttachmentImage,
  Task,
  type TaskRead,
  type TaskWrite,
  UploadAttachment,
} from "@todo/contract";
import { Schema } from "effect";
import {
  CliFailure,
  type Format,
  generatedAt,
  invalidArgs,
  printJson,
} from "./output.ts";
import {
  AttachmentView15,
  attachmentView15,
  OperationPosition15,
  operationPosition15,
  pickInOrder,
} from "./output-shapes.ts";

// Response shapes, local image upload preparation, and binary download rendering for
// `upload-attachment` (`tasks.uploadAttachment`) and `attachment-image` (`tasks.attachmentImage`),
// aligned with the Ledger single `version` field and frozen AttachmentView15 projections.

/** Maximum raw byte size permitted for uploaded image attachments (20 MiB). */
export const ATTACHMENT_IMAGE_LIMIT = 20 * 1024 * 1024;

/** Helpful validation error when the server rejects uploaded image bytes or MIME type. */
export const attachmentImageFailureMessage =
  "Invalid image attachment; ensure the file matches its MIME type and is at most 20 MiB.";

/** Branded AttachmentId schema reused from the Task attachment union. */
export const AttachmentIdSchema =
  Task.fields.attachments.schema.value.members[0].fields.id;

type FrozenSource<Fields extends Schema.Struct.Fields> = {
  readonly fields: Fields;
  readonly ast: { readonly annotations?: object | undefined };
};
type Has<Keys extends string> = Schema.Struct.Fields &
  Record<Keys, Schema.Struct.Fields[string]>;

/** Build the frozen `upload-attachment` response schema from attachment & position building blocks. */
export const uploadAttachmentResponse15 = <
  File extends Has<"id" | "name" | "label" | "added_at" | "kind" | "path">,
  Image extends Has<
    "id" | "name" | "label" | "added_at" | "kind" | "path" | "byte_size"
  >,
  Link extends Has<"id" | "name" | "label" | "added_at" | "kind" | "url">,
  Position extends Has<"generation" | "seq">,
>(
  members: {
    readonly file: FrozenSource<File>;
    readonly image: FrozenSource<Image>;
    readonly link: FrozenSource<Link>;
  },
  position: FrozenSource<Position>,
) =>
  Schema.Struct({
    generated_at: Schema.String,
    task: Schema.Struct({
      id: Schema.String,
      version: Schema.Number,
      attachments: Schema.Array(
        attachmentView15(members, { exists: Schema.NullOr(Schema.Boolean) }),
      ),
    }),
    operation_position: Schema.optionalKey(operationPosition15(position)),
  });

/** Frozen JSON response schema for `todo upload-attachment`. */
export const UploadAttachmentResponse15 = Schema.Struct({
  generated_at: Schema.String,
  task: Schema.Struct({
    id: Schema.String,
    version: Schema.Number,
    attachments: Schema.Array(
      AttachmentView15({ exists: Schema.NullOr(Schema.Boolean) }),
    ),
  }),
  operation_position: Schema.optionalKey(OperationPosition15),
});

/** Build the frozen `attachment-image` JSON response schema from an `AttachmentImage`-like struct. */
export const attachmentImageResponse15 = <
  Image extends Has<"mime_type" | "data">,
>(
  source: FrozenSource<Image>,
) =>
  Schema.Struct({
    generated_at: Schema.String,
    ...pickInOrder(source.fields, ["mime_type"]),
    data: Schema.optionalKey(source.fields.data),
    path: Schema.optionalKey(Schema.String),
    byte_size: Schema.optionalKey(Schema.Int),
  });

/** Frozen JSON response schema for `todo attachment-image`. */
export const AttachmentImageResponse15 = Schema.Struct({
  generated_at: Schema.String,
  ...pickInOrder(AttachmentImage.fields, ["mime_type"]),
  data: Schema.optionalKey(AttachmentImage.fields.data),
  path: Schema.optionalKey(Schema.String),
  byte_size: Schema.optionalKey(Schema.Int),
});

const extensionMime = new Map<
  string,
  typeof UploadAttachment.fields.mime_type.Type
>([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
]);

const decodeMime = Schema.decodeUnknownSync(UploadAttachment.fields.mime_type);
const decodeName = Schema.decodeUnknownSync(
  UploadAttachment.fields.name.schema,
);
const decodeLabel = Schema.decodeUnknownSync(
  UploadAttachment.fields.label.schema,
);
const decodeUpload = Schema.decodeUnknownSync(UploadAttachment);

/** Infer a supported image MIME type from a file path extension. */
export function inferImageMime(filePath: string) {
  return extensionMime.get(extname(filePath).toLowerCase());
}

/** Resolve and validate `--mime` or infer the MIME type from the image path. */
export function resolveImageMime(
  filePath: string,
  explicitMime?: string,
): typeof UploadAttachment.fields.mime_type.Type {
  if (explicitMime !== undefined) {
    try {
      return decodeMime(explicitMime);
    } catch {
      throw invalidArgs(
        "Unsupported image MIME type; use image/png, image/jpeg, image/gif, or image/webp.",
      );
    }
  }
  const inferred = inferImageMime(filePath);
  if (!inferred)
    throw invalidArgs(
      "Cannot infer image MIME type from file extension; pass --mime image/png|image/jpeg|image/gif|image/webp.",
    );
  return inferred;
}

/** Validate and encode a local image file plus optional metadata before resolving Task Version. */
export function prepareUploadInput(options: {
  readonly filePath: string;
  readonly bytes: Uint8Array;
  readonly mime?: string;
  readonly name?: string;
  readonly label?: string;
}): Omit<typeof UploadAttachment.Type, "from_version"> {
  const mime_type = resolveImageMime(options.filePath, options.mime);
  if (options.bytes.length === 0)
    throw invalidArgs("Image file must not be empty.");
  if (options.bytes.length > ATTACHMENT_IMAGE_LIMIT)
    throw invalidArgs("Image file exceeds the 20 MiB upload limit.");
  let name: string | undefined;
  if (options.name !== undefined) {
    try {
      name = decodeName(options.name);
    } catch {
      throw invalidArgs("--name must be 1 to 200 characters.");
    }
  }
  let label: string | undefined;
  if (options.label !== undefined) {
    try {
      label = decodeLabel(options.label);
    } catch {
      throw invalidArgs("--label must be 1 to 200 characters.");
    }
  }
  const data = Buffer.from(options.bytes).toString("base64");
  const candidate = {
    from_version: 1,
    mime_type,
    data,
    ...(name !== undefined && { name }),
    ...(label !== undefined && { label }),
  };
  try {
    decodeUpload(candidate);
  } catch (error) {
    throw invalidArgs(`Invalid upload attachment input: ${String(error)}`);
  }
  return {
    mime_type,
    data,
    ...(name !== undefined && { name }),
    ...(label !== undefined && { label }),
  };
}

/** Project Attachment existence flags for Task attachment responses. */
export function attachmentStatus(
  items: NonNullable<TaskRead["attachments"]>,
): (typeof UploadAttachmentResponse15.Type)["task"]["attachments"] {
  return items.map((value) => ({
    ...value,
    exists: value.kind === "link" ? null : existsSync(value.path),
  }));
}

/** Project a `TaskWrite` receipt into candidate 15's frozen Task attachment response shape. */
export function uploadAttachmentResponse(
  task: TaskRead & {
    readonly operation_position?: TaskWrite["operation_position"];
  },
): typeof UploadAttachmentResponse15.Type {
  return {
    generated_at: generatedAt(),
    task: {
      id: task.id,
      version: task.version,
      attachments: attachmentStatus(task.attachments ?? []),
    },
    ...(task.operation_position && {
      operation_position: task.operation_position,
    }),
  };
}

/** Decode and verify canonical base64 bytes returned by `tasks.attachmentImage`. */
export function decodeImageBytes(data: string): Buffer {
  if (data.length === 0)
    throw new CliFailure(
      1,
      "invalid_response",
      "The Todo server returned an empty image payload.",
    );
  const bytes = Buffer.from(data, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== data)
    throw new CliFailure(
      1,
      "invalid_response",
      "The Todo server returned an invalid image encoding.",
    );
  return bytes;
}

/** Render `todo attachment-image` output for stdout or post-write `--output` confirmation. */
export function renderAttachmentImage(
  image: typeof AttachmentImage.Type,
  byteSize: number,
  format: Format,
  outputPath?: string,
) {
  if (format === "json")
    return printJson(AttachmentImageResponse15, {
      generated_at: generatedAt(),
      mime_type: image.mime_type,
      ...(outputPath !== undefined
        ? { path: outputPath, byte_size: byteSize }
        : { data: image.data }),
    });
  if (format === "table")
    return outputPath !== undefined
      ? `MIME_TYPE\tBYTE_SIZE\tPATH\n${image.mime_type}\t${byteSize}\t${outputPath}\n`
      : `MIME_TYPE\tBYTE_SIZE\tDATA\n${image.mime_type}\t${byteSize}\t${image.data}\n`;
  return outputPath !== undefined
    ? `# Attachment Image\n\n- mime_type: ${image.mime_type}\n- path: ${outputPath}\n- byte_size: ${byteSize}\n`
    : `# Attachment Image\n\n- mime_type: ${image.mime_type}\n- byte_size: ${byteSize}\n\n${image.data}\n`;
}

/** Manual and CLI `--help` entries for `upload-attachment` and `attachment-image`. */
export const attachmentImageGuides = {
  "upload-attachment": {
    purpose:
      "Upload an image file (PNG, JPEG, GIF, or WebP, up to 20 MiB) to a Task as a managed attachment.",
    synopsis:
      "todo upload-attachment <task-id> <file> [--mime <mime>] [--name <text>] [--label <text>] [--expected-version <N>]",
    flags: [
      "--mime image/png|image/jpeg|image/gif|image/webp (optional when inferred from file extension)",
      "--name <text>",
      "--label <text>",
      "--expected-version <N> (optional)",
    ],
    output: "JSON returns generated_at, task, and operation_position.",
    examples: [
      "todo upload-attachment TASK ./screenshot.png --label repro --format json",
      "todo upload-attachment TASK ./diagram.bin --mime image/webp --name arch --expected-version 3",
    ],
  },
  "attachment-image": {
    purpose:
      "Fetch a managed image attachment from a Task and print it or save the decoded bytes with --output.",
    synopsis:
      "todo attachment-image <task-id> <attachment-id> [--output <path>]",
    flags: ["--output <path> (write decoded image bytes to file)"],
    output:
      "JSON returns generated_at and mime_type with base64 data (or path and byte_size when --output is given).",
    examples: [
      "todo attachment-image TASK ATTACHMENT --output ./downloaded.png",
      "todo attachment-image TASK ATTACHMENT --format json",
    ],
  },
} as const;
