import type { ProfileSnapshot } from "@todo/client-core";
import type {
  AttachManyReport,
  AttachManyRow,
  AttachmentImage,
} from "@todo/contract";
import type {
  AttachLocation,
  AttachManyPayload,
  UploadAttachmentPayload,
} from "./attachment-commands.ts";
import type { Task } from "./commands.ts";

export type TaskAttachment = NonNullable<Task["attachments"]>[number];
export type AttachmentKind = AttachLocation["kind"];
export type ImageMimeType = UploadAttachmentPayload["mime_type"];

export const ATTACHMENT_IMAGE_LIMIT = 20 * 1024 * 1024;
export const MAX_PATH = 4_096;
export const MAX_URL = 8_192;
export const MAX_NAME = 200;
export const MAX_ATTACHMENTS_PER_TASK = 100;
export const MAX_BATCH_ITEMS = 1_000;

export const ALLOWED_IMAGE_MIMES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export type AttachmentDraftItem =
  | {
      readonly kind: "file" | "image";
      readonly path: string;
      readonly name?: string;
      readonly label?: string;
    }
  | {
      readonly kind: "link";
      readonly url: string;
      readonly name?: string;
      readonly label?: string;
    };

export type AttachmentDrawn = {
  readonly through: ProfileSnapshot["through"];
  readonly task: Task;
};

export type AttachManyDrawn = {
  readonly through: ProfileSnapshot["through"];
  readonly tasks: readonly Task[];
  readonly byId: ReadonlyMap<Task["id"], Task>;
  readonly projectNames: ReadonlyMap<string, string>;
};

export function attachmentDisplayName(
  attachment: TaskAttachment,
  index: number,
): string {
  return attachment.label ?? attachment.name ?? `Attachment ${index + 1}`;
}

export function attachmentTarget(attachment: TaskAttachment): string {
  return attachment.kind === "link" ? attachment.url : attachment.path;
}

export function validateOptionalName(
  value: string,
  field: "Name" | "Label",
):
  | { readonly ok: true; readonly value: string | undefined }
  | { readonly ok: false; readonly error: string } {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: undefined };
  if (trimmed.length > MAX_NAME)
    return {
      ok: false,
      error: `${field} must be at most ${MAX_NAME} characters.`,
    };
  return { ok: true, value: trimmed };
}

export function validateAttachmentLabel(
  raw: string,
):
  | { readonly ok: true; readonly label: string | null }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, label: null };
  if (trimmed.length > MAX_NAME)
    return {
      ok: false,
      error: `Label must be at most ${MAX_NAME} characters.`,
    };
  return { ok: true, label: trimmed };
}

export function validateAttachmentLocation(
  kind: AttachmentKind,
  rawTarget: string,
):
  | { readonly ok: true; readonly location: AttachLocation }
  | { readonly ok: false; readonly error: string } {
  const value = rawTarget.trim();
  if (!value) {
    return {
      ok: false,
      error:
        kind === "link"
          ? "Enter a link URL."
          : "Enter an absolute path starting with /.",
    };
  }
  if (kind === "link") {
    if (value.length > MAX_URL)
      return {
        ok: false,
        error: `URL must be at most ${MAX_URL} characters.`,
      };
    if (!/^[a-z][a-z\d+.-]*:[^\s]*$/iu.test(value))
      return {
        ok: false,
        error: "Enter a valid URI such as https://example.com.",
      };
    for (const ch of value) {
      const code = ch.charCodeAt(0);
      if (code <= 32 || code === 127)
        return { ok: false, error: "URL cannot contain control characters." };
    }
    try {
      const uri = new URL(value);
      if (
        (uri.protocol === "http:" || uri.protocol === "https:") &&
        uri.hostname === ""
      ) {
        return { ok: false, error: "HTTP(S) URLs must include a host name." };
      }
    } catch {
      return { ok: false, error: "Enter a valid URL." };
    }
    return { ok: true, location: { kind: "link", url: value } };
  }
  if (value.length > MAX_PATH)
    return {
      ok: false,
      error: `Path must be at most ${MAX_PATH} characters.`,
    };
  if (!/^\/[^\0]*$/u.test(value))
    return {
      ok: false,
      error: "File or image path must be an absolute path starting with /.",
    };
  return {
    ok: true,
    location:
      kind === "file"
        ? { kind: "file", path: value }
        : { kind: "image", path: value },
  };
}

export function validateAttachmentDraft(
  kind: AttachmentKind,
  target: string,
  nameInput: string,
  labelInput: string,
):
  | {
      readonly ok: true;
      readonly location: AttachLocation;
      readonly item: AttachmentDraftItem;
      readonly name?: string;
      readonly label?: string;
    }
  | { readonly ok: false; readonly error: string } {
  const loc = validateAttachmentLocation(kind, target);
  if (!loc.ok) return loc;
  const name = validateOptionalName(nameInput, "Name");
  if (!name.ok) return name;
  const label = validateOptionalName(labelInput, "Label");
  if (!label.ok) return label;
  const extras = {
    ...(name.value === undefined ? {} : { name: name.value }),
    ...(label.value === undefined ? {} : { label: label.value }),
  };
  return {
    ok: true,
    location: loc.location,
    item: { ...loc.location, ...extras },
    ...extras,
  };
}

export function validateImageUpload(
  mimeType: string,
  byteSize: number,
  nameInput = "",
  labelInput = "",
):
  | {
      readonly ok: true;
      readonly mimeType: ImageMimeType;
      readonly name?: string;
      readonly label?: string;
    }
  | { readonly ok: false; readonly error: string } {
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    return {
      ok: false,
      error: "Supported image types: PNG, JPEG, GIF, or WebP.",
    };
  }
  if (byteSize <= 0) return { ok: false, error: "Image file is empty." };
  if (byteSize > ATTACHMENT_IMAGE_LIMIT) {
    return {
      ok: false,
      error: "Image exceeds the 20 MiB upload limit.",
    };
  }
  const name = validateOptionalName(nameInput, "Name");
  if (!name.ok) return name;
  const label = validateOptionalName(labelInput, "Label");
  if (!label.ok) return label;
  return {
    ok: true,
    mimeType: mimeType as ImageMimeType,
    ...(name.value === undefined ? {} : { name: name.value }),
    ...(label.value === undefined ? {} : { label: label.value }),
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function imageDataUrl(image: AttachmentImage): string | undefined {
  if (!ALLOWED_IMAGE_MIMES.has(image.mime_type) || !image.data)
    return undefined;
  return `data:${image.mime_type};base64,${image.data}`;
}

export function captureAttachmentDrawn(
  snapshot: ProfileSnapshot,
  task: Task,
): AttachmentDrawn {
  return {
    through: snapshot.through,
    task: snapshot.tasks?.get(task.id) ?? task,
  };
}

export function hasAttachmentSnapshotDrifted(
  drawn: AttachmentDrawn,
  liveSnapshot: ProfileSnapshot,
  liveTask: Task,
): boolean {
  return (
    drawn.through?.generation !== liveSnapshot.through?.generation ||
    drawn.through?.seq !== liveSnapshot.through?.seq ||
    drawn.task.version !== liveTask.version
  );
}

export function captureAttachManyDrawn(
  snapshot: ProfileSnapshot,
  priorityIds?: readonly Task["id"][],
): AttachManyDrawn {
  const byId = new Map(snapshot.tasks);
  const seen = new Set<Task["id"]>();
  const tasks: Task[] = [];
  if (priorityIds) {
    for (const id of priorityIds) {
      const t = byId.get(id);
      if (!t || seen.has(id)) continue;
      seen.add(id);
      tasks.push(t);
    }
  }
  for (const t of snapshot.tasks.values()) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    tasks.push(t);
  }
  return {
    through: snapshot.through,
    tasks,
    byId,
    projectNames: new Map(
      snapshot.catalog.projects.map((project) => [project.id, project.name]),
    ),
  };
}

export function hasAttachManyDrifted(
  drawn: AttachManyDrawn,
  live: ProfileSnapshot,
): boolean {
  return (
    drawn.through.generation !== live.through.generation ||
    drawn.through.seq !== live.through.seq
  );
}

export function retainAttachManyTaskIds(
  selected: ReadonlySet<Task["id"]>,
  drawn: AttachManyDrawn,
): Set<Task["id"]> {
  const next = new Set<Task["id"]>();
  for (const id of selected) {
    if (drawn.byId.has(id)) next.add(id);
  }
  return next;
}

export function buildAttachManyRequest(
  drawn: AttachManyDrawn,
  selectedIds: ReadonlySet<Task["id"]>,
  attachments: readonly AttachmentDraftItem[],
  dryRun: boolean,
):
  | { readonly ok: true; readonly payload: AttachManyPayload }
  | { readonly ok: false; readonly error: string } {
  const chosen = drawn.tasks.filter((task) => selectedIds.has(task.id));
  if (chosen.length === 0)
    return { ok: false, error: "Select at least one Task." };
  if (chosen.length > MAX_BATCH_ITEMS)
    return {
      ok: false,
      error: `Select at most ${MAX_BATCH_ITEMS} Tasks.`,
    };
  if (attachments.length === 0)
    return { ok: false, error: "Add at least one Attachment." };
  if (attachments.length > MAX_ATTACHMENTS_PER_TASK)
    return {
      ok: false,
      error: `Add at most ${MAX_ATTACHMENTS_PER_TASK} Attachments per batch.`,
    };
  const items = chosen.map((task) => ({
    task_id: task.id,
    // Always carry the drawn View Version, never the live Version after background drift.
    from_version: task.version,
    attachments,
  }));
  return {
    ok: true,
    payload: {
      items: items as unknown as AttachManyPayload["items"],
      dry_run: dryRun,
    },
  };
}

export function formatAttachManySummary(report: AttachManyReport): string {
  const { attached, unchanged, rejected } = report.totals;
  const prefix = report.dry_run ? "Preview" : "Applied";
  return `${prefix}: ${attached} attached, ${unchanged} unchanged, ${rejected} rejected.`;
}

export function attachManyRowsByTaskId(
  report: AttachManyReport | undefined,
): ReadonlyMap<Task["id"], AttachManyRow> {
  if (!report) return new Map();
  const map = new Map<Task["id"], AttachManyRow>();
  for (const row of report.items) {
    if (row.task_id) map.set(row.task_id, row);
  }
  return map;
}
