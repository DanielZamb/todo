import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import type { AttachManyReport } from "@todo/contract";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopSession } from "../App.tsx";
import { loadFencedAttachmentImage } from "../session/session-types.ts";
import { AttachManyDialogBody } from "./attach-many-dialog.tsx";
import {
  type AttachmentEditing,
  AttachmentsPanel,
} from "./attachments-panel.tsx";
import type { Task } from "./commands.ts";
import type { DependencyLists } from "./dependency-lists.ts";
import { TaskDetailTabs } from "./task-detail-tabs.tsx";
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
const imgAtt = {
  id: "att-img",
  kind: "image",
  path: "/tmp/shot.png",
  name: "shot.png",
  added_at: "2026-11-21T00:00:00Z",
};

const baseTask = fixtureTask({
  id: taskId,
  title: "Ship attachments",
  version: ver(2),
  attachments: [linkAtt, imgAtt] as never,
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
  const snapshot =
    overrides.snapshot ?? makeSnapshot(10, [baseTask, otherTask]);
  return {
    session: mockSession,
    snapshot,
    task: baseTask,
    canWrite: true,
    busy: false,
    ...overrides,
  };
}

it("renders interactive <dl> list preserving HiddenValue, Preview image button, loaded <img>, and inline label editor", () => {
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
  expect(html).toContain("<dl>");
  expect(html).toContain("Reveal Launch plan");
  expect(html).toContain('data-testid="preview-image-att-img"');
  expect(html).not.toContain('data-testid="preview-image-att-link"');
  expect(html).toContain("Hide preview");
  expect(html).toContain('src="data:image/png;base64,iVBORw=="');
  expect(html).toContain('aria-label="Label for Launch plan"');
  expect(html).toContain('value="Renamed plan"');
});

it("shows offline notice, unknown/stale_scope alerts with Reload, and preserves drift detection", () => {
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
  expect(unknownHtml).toContain('role="alert"');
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

it("renders AttachManyDialogBody with offline notice, queued drafts, row statuses, and totals", () => {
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
          message: "Version mismatch",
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
        canWrite={false}
        pending={false}
        write={{
          state: { kind: "idle" },
          submit: () => false,
          reset: () => {},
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

  expect(html).toContain("Offline (read only)");
  expect(html).toContain("Spec · https://example.com/spec");
  expect(html).toContain("Would attach 1");
  expect(html).toContain('data-state="rejected"');
  expect(html).toContain("Version mismatch (v9)");
  expect(html).toContain("Preview: 1 attached, 0 unchanged, 1 rejected.");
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
