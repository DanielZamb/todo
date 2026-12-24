import type { IntentOutcome, ProfileSnapshot } from "@todo/client-core";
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
import {
  validateElectronAttachmentTarget,
  validateElectronFilePath,
  validateElectronLinkUrl,
} from "./attachment-validation.ts";
import type { Task } from "./commands.ts";

export type TaskAttachment = NonNullable<Task["attachments"]>[number];
export type AttachmentKind = AttachLocation["kind"];
export type ImageMimeType = UploadAttachmentPayload["mime_type"];
export type AttachmentWriteBlock = "offline" | "conflict" | "unknown" | "draft";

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

export function isJiraLabel(label: string | undefined): boolean {
  return label?.trim().toLowerCase() === "jira";
}

// A backslash separates folders only in a Windows path; in a POSIX one it is part of a name.
const windowsPath = /^[A-Za-z]:[\\/]/u;
const pathSeparators = (path: string) =>
  windowsPath.test(path) ? /[\\/]/u : "/";

export function attachmentCardTitle(
  attachment: TaskAttachment,
  index: number,
): string {
  const explicitName = attachment.name?.trim();
  if (explicitName) return explicitName;
  if (attachment.kind === "link") {
    try {
      const parsed = new URL(attachment.url);
      if (parsed.hostname) return parsed.hostname;
    } catch {
      // Fall back to full URL below when non-hierarchical URI is used.
    }
    return attachment.url || `Attachment ${index + 1}`;
  }
  const base = attachment.path
    .split(pathSeparators(attachment.path))
    .filter(Boolean)
    .pop();
  return base || `Attachment ${index + 1}`;
}

export function attachmentBadgeText(
  attachment: TaskAttachment,
): { readonly text: string; readonly jira: boolean } | undefined {
  const trimmed = attachment.label?.trim();
  if (!trimmed) return undefined;
  return isJiraLabel(trimmed)
    ? { text: "Jira", jira: true }
    : { text: trimmed, jira: false };
}

export function formatAttachmentSize(byteSize: number): string {
  if (byteSize < 1024) return `${byteSize} B`;
  if (byteSize < 1024 * 1024) return `${(byteSize / 1024).toFixed(1)} KB`;
  return `${(byteSize / (1024 * 1024)).toFixed(1)} MB`;
}

export function splitLocationPath(location: string): {
  readonly dir: string;
  readonly stem: string;
  readonly tail: string;
} {
  const schemeEnd = location.indexOf("://");
  const split = Math.max(
    location.lastIndexOf("/"),
    windowsPath.test(location) ? location.lastIndexOf("\\") : -1,
  );
  if (split < 0 || (schemeEnd >= 0 && split <= schemeEnd + 2)) {
    return {
      dir: "",
      stem: location.slice(0, Math.max(0, location.length - 12)),
      tail: location.slice(-12),
    };
  }
  const tailStart = Math.max(split, location.length - 12);
  return {
    dir: location.slice(0, split),
    stem: location.slice(split, tailStart),
    tail: location.slice(tailStart),
  };
}

export function sanitizeErrorCopy(raw: string): string {
  let cleaned = raw.trim();
  while (/^(?:error\s+\d+|http\s+\d{3})\s*[-:]\s*/iu.test(cleaned)) {
    cleaned = cleaned
      .replace(/^(?:error\s+\d+|http\s+\d{3})\s*[-:]\s*/iu, "")
      .trim();
  }
  return cleaned || "Could not complete the Attachment request.";
}

export function formatAttachmentWriteError(
  outcome:
    | IntentOutcome
    | { readonly kind: "idle" }
    | { readonly kind: "pending" },
): string | undefined {
  if (outcome.kind === "refused") {
    switch (outcome.refusal.status) {
      case 409:
        return "Task changed elsewhere. Reload to refresh Attachments before writing.";
      case 401:
        return "Sign in again to modify Attachments.";
      case 403:
        return "You do not have permission to modify Attachments on this Task.";
      case 404:
        return "This Task or Attachment could not be found.";
      case 413:
        return "Attachment exceeds the allowed size limit.";
      default:
        return sanitizeErrorCopy(outcome.reason);
    }
  }
  if (outcome.kind === "failed")
    return sanitizeErrorCopy(outcome.error.message);
  if (outcome.kind === "unknown") return sanitizeErrorCopy(outcome.reason);
  if (outcome.kind === "stale_scope") {
    return "The authorized scope changed. Open History or Reload before trying again.";
  }
  return undefined;
}

export function formatFileInputRejection(reasons: readonly string[]): string {
  if (reasons.includes("file-type")) {
    return "Supported image types: PNG, JPEG, GIF, or WebP.";
  }
  if (reasons.includes("file-too-large")) {
    return "Image exceeds the 20 MiB upload limit.";
  }
  if (reasons.includes("file-too-small")) {
    return "Image file is empty.";
  }
  if (reasons.includes("too-many-files")) {
    return "Upload one image at a time.";
  }
  return "Selected image could not be uploaded.";
}

export function formatAttachManyRowStatus(
  row: AttachManyRow,
  dryRun: boolean,
): string {
  if (row.outcome === "rejected") {
    const message = sanitizeErrorCopy(row.error?.message ?? "Rejected");
    const ver =
      row.current_version === null ? "" : ` (v${row.current_version})`;
    return `${message}${ver}`;
  }
  if (row.outcome === "attached") {
    return dryRun ? `Would attach ${row.attached}` : `Attached ${row.attached}`;
  }
  return dryRun ? "No change" : "Unchanged";
}

export function draftFromAttachment(
  attachment: TaskAttachment,
): AttachmentDraftItem {
  const extras = {
    ...(attachment.name ? { name: attachment.name } : {}),
    ...(attachment.label ? { label: attachment.label } : {}),
  };
  return attachment.kind === "link"
    ? { kind: "link", url: attachment.url, ...extras }
    : { kind: attachment.kind, path: attachment.path, ...extras };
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
  if (kind === "link") {
    const check = validateElectronLinkUrl(rawTarget);
    if (!check.ok) return { ok: false, error: check.error };
    return { ok: true, location: { kind: "link", url: check.url } };
  }
  const check = validateElectronFilePath(rawTarget);
  if (!check.ok) return { ok: false, error: check.error };
  return {
    ok: true,
    location:
      kind === "file"
        ? { kind: "file", path: check.path }
        : { kind: "image", path: check.path },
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
  for (const attachment of attachments) {
    const check = validateElectronAttachmentTarget(attachment);
    if (!check.ok) return { ok: false, error: check.error };
  }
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

export function resolveLightboxView(
  attachments: readonly TaskAttachment[],
  previews: Readonly<Record<string, AttachmentImage>>,
  lightboxId: TaskAttachment["id"] | undefined,
): {
  readonly title: string;
  readonly src: string | undefined;
  readonly caption: string | undefined;
} {
  const index = lightboxId
    ? attachments.findIndex((item) => item.id === lightboxId)
    : -1;
  const attachment = index >= 0 ? attachments[index] : undefined;
  const image = lightboxId ? previews[lightboxId] : undefined;
  const src = image ? imageDataUrl(image) : undefined;
  const byteSize =
    attachment?.kind === "image"
      ? (attachment as { readonly byte_size?: number }).byte_size
      : undefined;
  return {
    title: attachment
      ? attachmentCardTitle(attachment, index)
      : "Image preview",
    src: attachment ? src : undefined,
    caption:
      byteSize !== undefined
        ? `Copied image · ${formatAttachmentSize(byteSize)}`
        : attachment?.kind === "image"
          ? attachment.path
          : undefined,
  };
}

export async function prepareImageUploadPayload(
  file: File,
  nameInput: string,
  labelInput: string,
  onReading?: () => void,
): Promise<
  | {
      readonly ok: true;
      readonly payload: Omit<UploadAttachmentPayload, "from_version">;
    }
  | { readonly ok: false; readonly error: string }
> {
  const precheck = validateImageUpload(
    file.type,
    file.size,
    nameInput,
    labelInput,
  );
  if (!precheck.ok) return precheck;
  onReading?.();
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = validateImageUpload(
      file.type,
      bytes.byteLength,
      nameInput,
      labelInput,
    );
    if (!check.ok) return check;
    const fileName = check.name ?? (file.name.trim() || undefined);
    return {
      ok: true,
      payload: {
        mime_type: check.mimeType,
        data: bytesToBase64(bytes),
        ...(fileName === undefined ? {} : { name: fileName }),
        ...(check.label === undefined ? {} : { label: check.label }),
      },
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : "Could not read image file.",
    };
  }
}
