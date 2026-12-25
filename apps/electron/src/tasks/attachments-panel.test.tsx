import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import type { AttachManyReport } from "@todo/contract";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopSession } from "../App.tsx";
import { loadFencedAttachmentImage } from "../session/session-types.ts";
import { AttachManyDialogBody } from "./attach-many-dialog.tsx";
import { attachToTask, labelTaskAttachment } from "./attachment-commands.ts";
import {
  type AttachmentEditing,
  AttachmentsPanel,
} from "./attachments-panel.tsx";

const loadText = async (path: string) => {
  const url = new URL(path, import.meta.url);
  const mod = (
    globalThis as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => {
          readFileSync(u: URL, enc: "utf8"): string;
        };
      };
    }
  ).process?.getBuiltinModule?.("node:fs");
  return mod ? mod.readFileSync(url, "utf8") : (await fetch(url)).text();
};

import type { Task } from "./commands.ts";
import type { DependencyLists } from "./dependency-lists.ts";
import { TaskDetailTabs } from "./task-detail-tabs.tsx";
import { TaskDetails } from "./task-details.tsx";
import { fixtureTask } from "./task-fixture.ts";

const taskId = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111" as Task["id"];
const otherId = "5c1f3a7e-0b1c-4d2e-9a3b-222222222222" as Task["id"];
const ver = (n: number) => n as Task["version"];
const inst = (s: string) => s as AttachManyReport["generated_at"];

const linkAtt = {
  id: "att-link",
  kind: "link",
  url: "https://example.com/plan",
  label: "Launch plan",
  added_at: "2026-11-21T00:00:00Z",
};
const jiraAtt = {
  id: "att-jira",
  kind: "link",
  url: "https://jira.example.com/browse/TODO-99",
  name: "TODO-99",
  label: "jira",
  added_at: "2026-11-21T00:00:00Z",
};
const imgAtt = {
  id: "att-img",
  kind: "image",
  path: "/tmp/shot.png",
  name: "shot.png",
  byte_size: 1536,
  added_at: "2026-11-21T00:00:00Z",
};
const fileAtt = {
  id: "att-file",
  kind: "file",
  path: "/work/docs/architecture-overview-v2.md",
  name: "Architecture overview",
  added_at: "2026-11-21T00:00:00Z",
};

const baseTask = fixtureTask({
  id: taskId,
  title: "Ship attachments",
  version: ver(2),
  attachments: [linkAtt, jiraAtt, imgAtt, fileAtt] as never,
});

const emptyTask = fixtureTask({
  id: taskId,
  title: "Empty task",
  version: ver(1),
  attachments: [] as never,
});

const otherTask = fixtureTask({
  id: otherId,
  title: "Follow-up task",
  version: ver(5),
});

function makeSnapshot(seq: number, tasks: readonly Task[]): ProfileSnapshot {
  return {
    profile_id: "profile-1",
    through: { generation: "G1", seq },
    tasks: new Map(tasks.map((t) => [t.id, t])),
    dependencies: new Map(),
    catalog: {
      projects: [],
      tags: [],
      profile: { id: "profile-1", name: "Work" },
    },
  } as unknown as ProfileSnapshot;
}

const mockSession = {
  submitTaskIntent: () => undefined,
  readAttachmentImage: async () => undefined,
} as unknown as DesktopSession;

function makeEditing(
  overrides: Partial<AttachmentEditing> = {},
): AttachmentEditing {
  const task = overrides.task ?? baseTask;
  const snapshot = overrides.snapshot ?? makeSnapshot(10, [task, otherTask]);
  return {
    session: mockSession,
    snapshot,
    task,
    canWrite: true,
    busy: false,
    ...overrides,
  };
}

it("renders @ui-sdk/react/file-input dropzone, <ul> card list with mixed cards, Jira badge, Copied image size, context-menu path rows without HiddenValue, loaded <img>, and inline label editor", () => {
  const html = renderToStaticMarkup(
    <AttachmentsPanel
      editing={makeEditing()}
      reveal={true}
      initial={{
        editingLabelId: "att-link",
        labelDraft: "Renamed plan",
        previews: {
          "att-img": { mime_type: "image/png", data: "iVBORw==" },
        },
      }}
    />,
  );
  expect(html).toContain('data-slot="file-input"');
  expect(html).toContain('data-slot="file-input-dropzone"');
  expect(html).toContain('data-slot="file-input-trigger"');
  expect(html).toContain('accept="image/png,image/jpeg,image/gif,image/webp"');
  expect(html).not.toContain('class="sr-only"');
  expect(html).toContain('<ul class="attachment-list"');
  expect(html).not.toContain("<dl>");
  expect(html).not.toContain("<section");
  expect(html).not.toContain("Reveal Launch plan");
  expect(html).not.toContain('data-slot="switch"');
  expect(html).toContain('data-slot="menu-context-trigger"');
  expect(html).toContain('data-testid="attachment-path-att-link"');
  expect(html).toContain('data-testid="attachment-path-att-file"');
  expect(html).toContain('data-jira="true"');
  expect(html).toContain("Copied image · 1.5 KB");
  expect(html).toContain('data-testid="preview-image-att-img"');
  expect(html).not.toContain('data-testid="preview-image-att-link"');
  expect(html).toContain("Hide preview");
  expect(html).toContain('src="data:image/png;base64,iVBORw=="');
  expect(html).toContain('aria-label="Expand preview for shot.png"');
  expect(html).toContain('aria-label="Label for Launch plan"');
  expect(html).toContain('value="Renamed plan"');
  expect(html).toContain('data-testid="open-add-attachment"');
  expect(html).toContain('data-testid="open-attach-many"');
});

it("renders clean empty state and stays visible without <section> inside Compact field drill-in", () => {
  const emptyHtml = renderToStaticMarkup(
    <AttachmentsPanel
      editing={makeEditing({ task: emptyTask })}
      reveal={false}
    />,
  );
  expect(emptyHtml.startsWith('<div class="attachments-panel"')).toBe(true);
  expect(emptyHtml).toContain("No Attachments yet.");
  expect(emptyHtml).not.toContain("<section");

  // Compact drill-in regression guard (task-editor-compact.css hides descendant `section` without [data-active]).
  const compactDetailsHtml = renderToStaticMarkup(
    <TaskDetails
      task={baseTask as never}
      catalog={{ projects: [], tags: [] } as never}
      activeField="attachments"
      attachments={makeEditing()}
    />,
  );
  const idx = compactDetailsHtml.indexOf('class="attachments-panel"');
  expect(idx).toBeGreaterThan(-1);
  expect(compactDetailsHtml.slice(idx)).not.toContain("<section");
  expect(compactDetailsHtml).toContain("Architecture overview");
});

it("shows offline notice, sanitized HTTP 409 / unknown / stale_scope alerts with Reload, and preserves zero raw 'error N -' prefixes", () => {
  const offlineHtml = renderToStaticMarkup(
    <AttachmentsPanel
      editing={makeEditing({
        canWrite: false,
        reason: "Offline (read only)",
      })}
      reveal={false}
    />,
  );
  expect(offlineHtml).toContain("Offline (read only)");

  const conflictHtml = renderToStaticMarkup(
    <AttachmentsPanel
      editing={makeEditing()}
      reveal={false}
      initial={{
        writeState: {
          kind: "refused",
          reason: "error 4 - Conflict: Version mismatch",
          current: null,
          refusal: { status: 409, body: {} } as never,
        },
      }}
    />,
  );
  expect(conflictHtml).toContain('role="alert"');
  expect(conflictHtml).not.toContain("error 4");
  expect(conflictHtml).toContain(
    "Reload to refresh Attachments before writing.",
  );
  expect(conflictHtml).toContain(">Reload<");

  const unknownHtml = renderToStaticMarkup(
    <AttachmentsPanel
      editing={makeEditing()}
      reveal={false}
      initial={{
        writeState: {
          kind: "unknown",
          code: "write_outcome_unknown",
          reason: "Connection lost before acknowledgment.",
          recovery: { kind: "history", task: taskId },
        },
      }}
    />,
  );
  expect(unknownHtml).toContain("Connection lost before acknowledgment.");
  expect(unknownHtml).toContain(">Reload<");

  const staleHtml = renderToStaticMarkup(
    <AttachmentsPanel
      editing={makeEditing()}
      reveal={false}
      initial={{ writeState: { kind: "stale_scope" } }}
    />,
  );
  expect(staleHtml).toContain("The authorized scope changed.");
});

it("always carries drawn.task.version in attachment commands rather than live drifted version", async () => {
  const calls: Array<{ name: string; from_version: number }> = [];
  const fakeApi = {
    tasks: {
      attach: ({ payload }: { payload: { from_version: number } }) => {
        calls.push({ name: "attach", from_version: payload.from_version });
        return payload;
      },
      labelAttachment: ({ payload }: { payload: { from_version: number } }) => {
        calls.push({
          name: "labelAttachment",
          from_version: payload.from_version,
        });
        return payload;
      },
    },
  } as never;

  const drawnTask = fixtureTask({ id: taskId, version: ver(2) });
  attachToTask(drawnTask.id, drawnTask.version, {
    kind: "link",
    url: "https://example.com",
  })(fakeApi, "profile-1" as never);
  labelTaskAttachment(
    drawnTask.id,
    drawnTask.version,
    "att-1" as never,
    "jira",
  )(fakeApi, "profile-1" as never);

  expect(calls).toEqual([
    { name: "attach", from_version: 2 },
    { name: "labelAttachment", from_version: 2 },
  ]);

  const [panelSrc, composeSrc, batchSrc] = await Promise.all([
    loadText("./attachments-panel.tsx"),
    loadText("./attachment-compose.tsx"),
    loadText("./attach-many-dialog.tsx"),
  ]);
  expect(composeSrc).toContain("maxSize={ATTACHMENT_IMAGE_LIMIT}");
  for (const call of panelSrc.matchAll(
    /\b(?:attachToTask|uploadTaskImage|labelTaskAttachment|detachFromTask)\([^;]+/gu,
  )) {
    expect(call[0]).toContain("drawn.task.version");
    expect(call[0]).not.toContain("editing.task.version");
  }
  for (const build of batchSrc.matchAll(
    /\bbuildAttachManyRequest\(([^,]+),/gu,
  )) {
    expect(build[1]?.trim()).toBe("drawn");
  }
});

it("wires AttachmentsPanel into TaskDetailTabs when dependencyEditing is passed while keeping read-only fallback without it", () => {
  const relations: DependencyLists = {
    state: "ready",
    dependsOn: [],
    blocks: [],
  };
  const shared = {
    task: baseTask,
    catalog: { projects: [], tags: [] } as never,
    tab: "attachments" as const,
    onTab: () => {},
    relations,
    history: {
      allowed: true,
      entries: undefined,
      context: { task: taskId, title: (id: string) => id },
      result: { current: null },
      open: () => {},
      viewOpen: false,
    },
    openNeighbour: () => {},
    copyText: async () => {},
  };

  const readOnly = renderToStaticMarkup(<TaskDetailTabs {...shared} />);
  expect(readOnly).not.toContain('aria-label="Attachments workspace"');
  expect(readOnly).toContain("Launch plan");

  const interactive = renderToStaticMarkup(
    <TaskDetailTabs {...shared} dependencyEditing={makeEditing()} />,
  );
  expect(interactive).toContain('aria-label="Attachments workspace"');
  expect(interactive).toContain('data-testid="open-attach-many"');
});

it("renders AttachManyDialogBody with SegmentedControl, seedItem, offline notice, sanitized row statuses, and totals", () => {
  const report = {
    generated_at: inst("2030-01-01T00:00:00.000Z"),
    dry_run: true,
    items: [
      {
        task_id: taskId,
        from_version: ver(2),
        current_version: ver(2),
        outcome: "attached",
        attached: 1,
      },
      {
        task_id: otherId,
        from_version: ver(5),
        current_version: ver(9),
        outcome: "rejected",
        attached: 0,
        error: {
          exit_code: 4,
          exit_meaning: "Conflict",
          code: "conflict",
          message: "error 4 - Version mismatch",
        },
      },
    ],
    totals: { attached: 1, unchanged: 0, rejected: 1 },
  } satisfies AttachManyReport;

  const html = renderToStaticMarkup(
    <Dialog open>
      <AttachManyDialogBody
        snapshot={makeSnapshot(10, [baseTask, otherTask])}
        priorityTaskIds={[taskId]}
        seedItem={{
          kind: "file",
          path: "/work/seed.pdf",
          name: "Seed PDF",
          label: "jira",
        }}
        canWrite={false}
        pending={false}
        write={{
          state: { kind: "idle" },
          submit: () => false,
          reset: () => {},
          stopWaiting: () => {},
          surface: { current: null },
          receipt: { current: null },
        }}
        onClose={() => {}}
        initial={{
          selected: [taskId, otherId],
          queued: [
            { kind: "link", url: "https://example.com/spec", label: "Spec" },
          ],
          report,
        }}
      />
    </Dialog>,
  );

  expect(html).not.toContain("<section");
  expect(html).toContain('data-slot="segmented-control"');
  expect(html).toContain("jira · /work/seed.pdf");
  expect(html).toContain("Offline (read only)");
  expect(html).toContain("Spec · https://example.com/spec");
  expect(html).toContain("Would attach 1");
  expect(html).toContain('data-state="rejected"');
  expect(html).not.toContain("error 4 -");
  expect(html).toContain("Version mismatch (v9)");
  expect(html).toContain("Preview: 1 attached, 0 unchanged, 1 rejected.");

  // P3-2: Candidate Task rows omit raw "(vN)" version jargon and keep titles left-aligned.
  expect(html).toContain(
    '<span class="attach-many-task-title">Ship attachments</span>',
  );
  expect(html).toContain(
    '<span class="attach-many-task-title">Follow-up task</span>',
  );
  expect(html).not.toContain("(v2)");
  expect(html).not.toContain("(v5)");
});

it("renders P3-2 inline validation error visibly inside Popover, non-collapsed inline preview <img>, and left-aligned Batch Attach CSS", async () => {
  const invalidHtml = renderToStaticMarkup(
    <AttachmentsPanel
      editing={makeEditing()}
      reveal={false}
      initial={{
        targetText: "not-a-valid-url",
        validationError: "Link URL must start with http:// or https://.",
      }}
    />,
  );
  const popoverIndex = invalidHtml.indexOf('class="attachments-add-popover"');
  expect(popoverIndex).toBeGreaterThan(-1);
  const errorIndex = invalidHtml.indexOf(
    'data-testid="attachment-validation-error"',
  );
  expect(errorIndex).toBeGreaterThan(popoverIndex);
  expect(invalidHtml).toContain("attachments-inline-error");
  expect(invalidHtml).toContain(
    "Link URL must start with http:// or https://.",
  );
  expect(invalidHtml).toContain('aria-invalid="true"');

  const previewHtml = renderToStaticMarkup(
    <AttachmentsPanel
      editing={makeEditing()}
      reveal={false}
      initial={{
        previews: {
          "att-img": { mime_type: "image/png", data: "iVBORw==" },
        },
      }}
    />,
  );
  expect(previewHtml).toContain('data-testid="preview-frame-att-img"');
  expect(previewHtml).toContain(
    '<img class="attachments-preview-img" src="data:image/png;base64,iVBORw=="',
  );

  const css = await loadText("./attachments.css");
  const rowRule =
    css.match(
      /\.attach-many-row,\s*\.attach-many-row\[data-slot="label"\]\s*\{[^}]+\}/u,
    )?.[0] ?? "";
  expect(rowRule).toContain("justify-content: flex-start;");
  expect(rowRule).toContain("text-align: start;");
  expect(css).toContain("min-block-size: 40px;");
});

it("satisfies CSS token, ARIA role, path, and <600-line hygiene across all attachments modules", async () => {
  const names = [
    "attachment-validation.ts",
    "attachment-state.ts",
    "attachment-native-hooks.ts",
    "use-attachment-desktop.ts",
    "task-editor-sections.tsx",
    "attachments-icons.tsx",
    "attachments-preview-dialog.tsx",
    "attachment-compose.tsx",
    "attachment-row.tsx",
    "attachments-panel.tsx",
    "attach-many-dialog.tsx",
  ] as const;
  const [attachmentsCss, ...texts] = await Promise.all([
    loadText("./attachments.css"),
    ...names.map((name) => loadText(`./${name}`)),
  ]);
  for (const [index, name] of names.entries()) {
    const text = texts[index] ?? "";
    const lineCount = text.split("\n").length - 1;
    expect(lineCount, `${name} < 600 lines`).toBeLessThan(600);
    expect(text, `${name} ARIA roles`).not.toMatch(
      /role=["'](?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)["']/u,
    );
    expect(text, `${name} machine paths`).not.toMatch(/\/Users\/|\/home\//u);
  }
  expect(attachmentsCss.length).toBeGreaterThan(0);
  expect(attachmentsCss).not.toMatch(/--warning|--tint-warning|--popover/u);
});

it("fences loadFencedAttachmentImage across profile mismatch, missing task, abort, and mid-flight scope change", async () => {
  const image = { mime_type: "image/png", data: "iVBORw==" } as const;
  const snapshot = makeSnapshot(10, [baseTask]);
  let requestCount = 0;
  const validScope = {
    profile: "profile-1",
    request: async () => {
      requestCount += 1;
      return image;
    },
  };
  const validView = () => ({
    view: {
      kind: "profile" as const,
      snapshot,
      profiles: [],
      reconnecting: false,
      signingOut: false,
      pending: [],
      canWrite: true,
    },
    scope: validScope as never,
  });

  expect(
    await loadFencedAttachmentImage(
      validView,
      "profile-1" as never,
      taskId,
      "att-img" as never,
    ),
  ).toEqual(image);
  expect(requestCount).toBe(1);

  expect(
    await loadFencedAttachmentImage(
      validView,
      "profile-other" as never,
      taskId,
      "att-img" as never,
    ),
  ).toBeUndefined();
  expect(requestCount).toBe(1);

  let switchedScopeReq = 0;
  expect(
    await loadFencedAttachmentImage(
      () => ({
        view: validView().view,
        scope: {
          profile: "profile-other",
          request: async () => {
            switchedScopeReq += 1;
            return image;
          },
        } as never,
      }),
      "profile-other" as never,
      taskId,
      "att-img" as never,
    ),
  ).toBeUndefined();
  expect(switchedScopeReq).toBe(0);

  expect(
    await loadFencedAttachmentImage(
      validView,
      "profile-1" as never,
      otherId,
      "att-img" as never,
    ),
  ).toBeUndefined();
  expect(requestCount).toBe(1);

  // Mid-flight scope replacement invalidates the read result.
  const otherScope = { profile: "profile-1", request: async () => image };
  let switched = false;
  const switchingScope = {
    profile: "profile-1",
    request: async () => {
      switched = true;
      return image;
    },
  };
  expect(
    await loadFencedAttachmentImage(
      () => ({
        view: validView().view,
        scope: (switched ? otherScope : switchingScope) as never,
      }),
      "profile-1" as never,
      taskId,
      "att-img" as never,
    ),
  ).toBeUndefined();

  // Abort during wait also returns undefined.
  const ac = new AbortController();
  const abortingScope = {
    profile: "profile-1",
    request: async () => {
      ac.abort();
      return image;
    },
  };
  expect(
    await loadFencedAttachmentImage(
      () => ({ view: validView().view, scope: abortingScope as never }),
      "profile-1" as never,
      taskId,
      "att-img" as never,
      { signal: ac.signal },
    ),
  ).toBeUndefined();
});

it("wires image decode onError fallback in AttachmentRow", async () => {
  const src = await loadText("./attachment-row.tsx");
  expect(src).toContain("setFailedPreviewUrl(previewUrl)");
  expect(src).toContain("onError={() => setFailedPreviewUrl(previewUrl)}");
  expect(src).toContain("Couldn’t display image preview.");
});

it("distinguishes unsaved draft, conflict, and unknown write blocks from offline in AttachManyDialogBody", () => {
  const renderBatch = (
    writeBlock: "draft" | "conflict" | "unknown" | "offline",
  ) =>
    renderToStaticMarkup(
      <Dialog open>
        <AttachManyDialogBody
          snapshot={makeSnapshot(10, [baseTask, otherTask])}
          priorityTaskIds={[taskId]}
          canWrite={false}
          writeBlock={writeBlock}
          pending={false}
          write={{
            state: { kind: "idle" },
            submit: () => false,
            reset: () => {},
            stopWaiting: () => {},
            surface: { current: null },
            receipt: { current: null },
          }}
          onClose={() => {}}
        />
      </Dialog>,
    );

  const draftHtml = renderBatch("draft");
  expect(draftHtml).toContain(
    "Save or discard your Task draft before previewing or batch attaching.",
  );
  expect(draftHtml).not.toContain("Offline (read only)");

  const conflictHtml = renderBatch("conflict");
  expect(conflictHtml).toContain(
    "Resolve the Task conflict before previewing or batch attaching.",
  );
  expect(conflictHtml).not.toContain("Offline (read only)");

  const unknownHtml = renderBatch("unknown");
  expect(unknownHtml).toContain(
    "Check History or reload before previewing or batch attaching.",
  );
  expect(unknownHtml).not.toContain("Offline (read only)");

  const offlineHtml = renderBatch("offline");
  expect(offlineHtml).toContain(
    "Offline (read only): reconnect to preview or batch attach.",
  );
});
