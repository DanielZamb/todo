import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import type { AttachManyReport } from "@todo/contract";
import {
  ATTACHMENT_IMAGE_LIMIT,
  attachManyRowsByTaskId,
  attachmentBadgeText,
  attachmentCardTitle,
  attachmentDisplayName,
  attachmentTarget,
  buildAttachManyRequest,
  bytesToBase64,
  captureAttachManyDrawn,
  captureAttachmentDrawn,
  draftFromAttachment,
  formatAttachManyRowStatus,
  formatAttachManySummary,
  formatAttachmentSize,
  formatAttachmentWriteError,
  formatFileInputRejection,
  hasAttachManyDrifted,
  hasAttachmentSnapshotDrifted,
  imageDataUrl,
  isJiraLabel,
  MAX_NAME,
  MAX_PATH,
  MAX_URL,
  retainAttachManyTaskIds,
  sanitizeErrorCopy,
  splitLocationPath,
  validateAttachmentLabel,
  validateAttachmentLocation,
  validateImageUpload,
  validateOptionalName,
} from "./attachment-state.ts";
import type { Task } from "./commands.ts";
import { fixtureTask } from "./task-fixture.ts";

const makeSnapshot = (seq: number, tasks: readonly Task[], generation = "G1") =>
  ({
    profile_id: "profile-1",
    through: { generation, seq },
    tasks: new Map(tasks.map((t) => [t.id, t])),
    dependencies: new Map(),
    catalog: { projects: [{ id: "p1", name: "Work" }], tags: [] },
  }) as unknown as ProfileSnapshot;

it("formats attachment display name, card title, badge, size, path split, and target across kinds", () => {
  const linkWithLabel = {
    id: "1",
    kind: "link",
    url: "https://example.com/browse/TODO-42",
    name: "Doc",
    label: "jira",
    added_at: "2026-11-21T00:00:00Z",
  } as const;
  expect(attachmentDisplayName(linkWithLabel as never, 0)).toBe("jira");
  expect(attachmentCardTitle(linkWithLabel as never, 0)).toBe("Doc");
  expect(isJiraLabel(linkWithLabel.label)).toBe(true);
  expect(attachmentBadgeText(linkWithLabel as never)).toEqual({
    text: "Jira",
    jira: true,
  });

  expect(
    attachmentCardTitle(
      {
        id: "2",
        kind: "link",
        url: "https://docs.example.org/spec",
        added_at: "2026-11-21T00:00:00Z",
      } as never,
      0,
    ),
  ).toBe("docs.example.org");

  expect(
    attachmentCardTitle(
      {
        id: "3",
        kind: "file",
        path: "/work/notes/roadmap-summary.md",
        added_at: "2026-11-21T00:00:00Z",
      } as never,
      0,
    ),
  ).toBe("roadmap-summary.md");

  expect(
    attachmentDisplayName(
      {
        id: "2",
        kind: "file",
        path: "/tmp/a.txt",
        added_at: "2026-11-21T00:00:00Z",
      } as never,
      1,
    ),
  ).toBe("Attachment 2");
  expect(
    attachmentTarget({
      id: "2",
      kind: "file",
      path: "/tmp/a.txt",
      added_at: "2026-11-21T00:00:00Z",
    } as never),
  ).toBe("/tmp/a.txt");

  expect(formatAttachmentSize(512)).toBe("512 B");
  expect(formatAttachmentSize(1536)).toBe("1.5 KB");
  expect(formatAttachmentSize(2 * 1024 * 1024)).toBe("2.0 MB");

  expect(splitLocationPath("/var/folders/very-long-filename-tail.png")).toEqual(
    {
      dir: "/var/folders",
      stem: "/very-long-filen",
      tail: "ame-tail.png",
    },
  );
});

it("sanitizes error prefixes, HTTP write refusals, FileInput rejections, Batch row errors, and row drafts", () => {
  expect(sanitizeErrorCopy("error 4 - Conflict: Version mismatch")).toBe(
    "Conflict: Version mismatch",
  );
  expect(sanitizeErrorCopy("HTTP 409: error 2 - Invalid location")).toBe(
    "Invalid location",
  );
  expect(sanitizeErrorCopy("   ")).toBe(
    "Could not complete the Attachment request.",
  );

  expect(
    formatAttachmentWriteError({
      kind: "refused",
      reason: "error 4 - Version conflict",
      current: null,
      refusal: { status: 409, body: {} } as never,
    }),
  ).toBe(
    "Task changed elsewhere. Reload to refresh Attachments before writing.",
  );
  expect(
    formatAttachmentWriteError({
      kind: "failed",
      error: { message: "error 2 - Attachment name is too long." } as never,
    }),
  ).toBe("Attachment name is too long.");
  expect(
    formatAttachmentWriteError({
      kind: "unknown",
      code: "write_outcome_unknown",
      reason: "Connection lost before acknowledgment.",
      recovery: { kind: "history" },
    }),
  ).toBe("Connection lost before acknowledgment.");
  expect(formatAttachmentWriteError({ kind: "stale_scope" })).toBe(
    "The authorized scope changed. Open History or Reload before trying again.",
  );

  expect(formatFileInputRejection(["file-type"])).toBe(
    "Supported image types: PNG, JPEG, GIF, or WebP.",
  );
  expect(formatFileInputRejection(["file-too-large"])).toBe(
    "Image exceeds the 20 MiB upload limit.",
  );
  expect(formatFileInputRejection(["file-too-small"])).toBe(
    "Image file is empty.",
  );
  expect(formatFileInputRejection(["too-many-files"])).toBe(
    "Upload one image at a time.",
  );

  expect(
    formatAttachManyRowStatus(
      {
        task_id: "t1" as Task["id"],
        from_version: 1 as Task["version"],
        current_version: 9 as Task["version"],
        outcome: "rejected",
        attached: 0,
        error: {
          exit_code: 4,
          exit_meaning: "Conflict",
          code: "conflict",
          message: "error 4 - Version mismatch",
        },
      },
      true,
    ),
  ).toBe("Version mismatch (v9)");

  expect(
    draftFromAttachment({
      id: "att-1",
      kind: "link",
      url: "https://example.com/spec",
      label: "jira",
      added_at: "2026-11-21T00:00:00Z",
    } as never),
  ).toEqual({
    kind: "link",
    url: "https://example.com/spec",
    label: "jira",
  });
});

it("validates link URIs, file/image paths, names, and labels", () => {
  expect(validateAttachmentLocation("link", "")).toMatchObject({ ok: false });
  expect(validateAttachmentLocation("link", "not a url")).toMatchObject({
    ok: false,
  });
  expect(validateAttachmentLocation("link", "https://")).toMatchObject({
    ok: false,
  });
  expect(
    validateAttachmentLocation("link", "https://example.com/\u0007"),
  ).toMatchObject({
    ok: false,
  });
  expect(
    validateAttachmentLocation(
      "link",
      `https://example.com/${"a".repeat(MAX_URL)}`,
    ),
  ).toMatchObject({ ok: false });
  expect(validateAttachmentLocation("link", "https://example.com/a")).toEqual({
    ok: true,
    location: { kind: "link", url: "https://example.com/a" },
  });

  expect(validateAttachmentLocation("file", "relative/path")).toMatchObject({
    ok: false,
  });
  expect(validateAttachmentLocation("image", "/bad\0path")).toMatchObject({
    ok: false,
  });
  expect(
    validateAttachmentLocation("file", `/${"a".repeat(MAX_PATH)}`),
  ).toMatchObject({ ok: false });
  expect(validateAttachmentLocation("image", "/tmp/diagram.png")).toEqual({
    ok: true,
    location: { kind: "image", path: "/tmp/diagram.png" },
  });
  expect(validateAttachmentLocation("file", "/work/docs/notes.md")).toEqual({
    ok: true,
    location: { kind: "file", path: "/work/docs/notes.md" },
  });
  expect(validateAttachmentLocation("file", "/work/docs/README.MD")).toEqual({
    ok: true,
    location: { kind: "file", path: "/work/docs/README.MD" },
  });

  for (const unsafeUrl of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "mailto:owner@example.com",
    "data:text/html,<script>alert(1)</script>",
    "https://user:pass@example.com/",
    "https://user@example.com/",
    "https://:@example.com/",
  ]) {
    expect(
      validateAttachmentLocation("link", unsafeUrl),
      unsafeUrl,
    ).toMatchObject({ ok: false });
  }

  for (const unsafePath of [
    "/work/run.sh",
    "/work/SCRIPT.SH",
    "/Applications/Evil.app",
    "/work/Evil.app/Contents/MacOS/bin",
    "/work/bundle.pkg/Payload",
    "/work/../etc/passwd",
    "/work/foo/..",
    "relative/path.txt",
    "/bad\0path",
  ]) {
    expect(
      validateAttachmentLocation("file", unsafePath),
      unsafePath,
    ).toMatchObject({ ok: false });
    expect(
      validateAttachmentLocation("image", unsafePath),
      unsafePath,
    ).toMatchObject({ ok: false });
  }

  expect(validateOptionalName("  ", "Name")).toEqual({
    ok: true,
    value: undefined,
  });
  expect(validateOptionalName("x".repeat(MAX_NAME + 1), "Name")).toMatchObject({
    ok: false,
  });
  expect(validateAttachmentLabel("   ")).toEqual({ ok: true, label: null });
  expect(validateAttachmentLabel("  Primary  ")).toEqual({
    ok: true,
    label: "Primary",
  });
});

it("enforces image MIME types, 20 MiB upload ceiling, and base64 data URLs", () => {
  expect(validateImageUpload("image/svg+xml", 128)).toMatchObject({
    ok: false,
  });
  expect(validateImageUpload("image/png", 0)).toMatchObject({ ok: false });
  expect(
    validateImageUpload("image/png", ATTACHMENT_IMAGE_LIMIT + 1),
  ).toMatchObject({ ok: false });
  expect(
    validateImageUpload("image/webp", ATTACHMENT_IMAGE_LIMIT, "hero.webp"),
  ).toEqual({
    ok: true,
    mimeType: "image/webp",
    name: "hero.webp",
  });

  const encoded = bytesToBase64(new Uint8Array([137, 80, 78, 71]));
  expect(encoded).toBe("iVBORw==");
  expect(imageDataUrl({ mime_type: "image/png", data: encoded })).toBe(
    "data:image/png;base64,iVBORw==",
  );
  expect(imageDataUrl({ mime_type: "image/png", data: "" })).toBeUndefined();
});

const ver = (n: number) => n as Task["version"];
const inst = (s: string) => s as AttachManyReport["generated_at"];

it("detects single-Task and batch drift and carries drawn from_version, never live version", () => {
  const task1 = fixtureTask({
    id: "5c1f3a7e-0b1c-4d2e-9a3b-111111111111" as Task["id"],
    title: "First",
    version: ver(3),
  });
  const task2 = fixtureTask({
    id: "5c1f3a7e-0b1c-4d2e-9a3b-222222222222" as Task["id"],
    title: "Second",
    version: ver(6),
  });
  const snapAtOpen = makeSnapshot(10, [task1, task2]);
  const drawn = captureAttachmentDrawn(snapAtOpen, task1);
  expect(hasAttachmentSnapshotDrifted(drawn, snapAtOpen, task1)).toBe(false);

  const bumpedVersion = fixtureTask({ ...task1, version: ver(4) });
  expect(hasAttachmentSnapshotDrifted(drawn, snapAtOpen, bumpedVersion)).toBe(
    true,
  );
  expect(
    hasAttachmentSnapshotDrifted(
      drawn,
      makeSnapshot(11, [task1, task2]),
      task1,
    ),
  ).toBe(true);
  expect(
    hasAttachmentSnapshotDrifted(
      drawn,
      makeSnapshot(10, [task1, task2], "G2"),
      task1,
    ),
  ).toBe(true);

  const batchDrawn = captureAttachManyDrawn(snapAtOpen, [task2.id]);
  expect(batchDrawn.tasks.map((t) => t.id)).toEqual([task2.id, task1.id]);
  const driftedLive = makeSnapshot(12, [bumpedVersion]);
  expect(hasAttachManyDrifted(batchDrawn, driftedLive)).toBe(true);
  expect([
    ...retainAttachManyTaskIds(
      new Set([task1.id, task2.id]),
      captureAttachManyDrawn(driftedLive),
    ),
  ]).toEqual([task1.id]);

  expect(
    buildAttachManyRequest(
      batchDrawn,
      new Set(),
      [{ kind: "link", url: "https://example.com" }],
      true,
    ),
  ).toMatchObject({ ok: false });
  expect(
    buildAttachManyRequest(batchDrawn, new Set([task1.id]), [], true),
  ).toMatchObject({
    ok: false,
  });
  expect(
    buildAttachManyRequest(
      batchDrawn,
      new Set([task1.id]),
      [{ kind: "link", url: "file:///etc/passwd" }],
      true,
    ),
  ).toMatchObject({ ok: false });
  expect(
    buildAttachManyRequest(
      batchDrawn,
      new Set([task1.id]),
      [{ kind: "file", path: "/work/run.sh" }],
      true,
    ),
  ).toMatchObject({ ok: false });
  expect(
    buildAttachManyRequest(
      batchDrawn,
      new Set([task1.id]),
      [{ kind: "file", path: "/work/Evil.app/Contents/Info.plist" }],
      true,
    ),
  ).toMatchObject({ ok: false });

  const built = buildAttachManyRequest(
    batchDrawn,
    new Set([task1.id]),
    [{ kind: "link", url: "https://example.com/spec" }],
    false,
  );
  expect(built).toEqual({
    ok: true,
    payload: {
      dry_run: false,
      items: [
        {
          task_id: task1.id,
          // Drawn Version 3, never live drifted Version 4.
          from_version: 3,
          attachments: [{ kind: "link", url: "https://example.com/spec" }],
        },
      ],
    },
  });
});

it("formats AttachMany summaries and indexes rows by task_id", () => {
  const report = {
    generated_at: inst("2030-01-01T00:00:00.000Z"),
    dry_run: true,
    items: [
      {
        task_id: "5c1f3a7e-0b1c-4d2e-9a3b-111111111111" as Task["id"],
        from_version: ver(1),
        current_version: ver(2),
        outcome: "rejected",
        attached: 0,
      },
      {
        task_id: null,
        from_version: ver(1),
        current_version: null,
        outcome: "rejected",
        attached: 0,
      },
    ],
    totals: { attached: 0, unchanged: 0, rejected: 2 },
  } satisfies AttachManyReport;
  expect(formatAttachManySummary(report)).toBe(
    "Preview: 0 attached, 0 unchanged, 2 rejected.",
  );
  const byTask = attachManyRowsByTaskId(report);
  expect(byTask.size).toBe(1);
  expect(
    byTask.get("5c1f3a7e-0b1c-4d2e-9a3b-111111111111" as Task["id"])?.outcome,
  ).toBe("rejected");
});
