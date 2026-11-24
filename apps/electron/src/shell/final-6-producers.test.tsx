import { expect, it } from "@effect/vitest";
import { createClientProfiler, type ProfileSnapshot } from "@todo/client-core";
import { type DiagnosticEvent, DiagnosticRunId } from "@todo/profiler";
import { Menu, MenuContent } from "@ui-sdk/react/menu";
import { StrictMode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  DesktopBridge,
  DesktopShellBridge,
} from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { ProfileId } from "../session/session-profiles.ts";
import type { SnapshotManifest } from "../session/session-snapshots.ts";
import { attachmentInteraction } from "../tasks/attachment-interactions.ts";
import { AttachmentRow } from "../tasks/attachment-row.tsx";
import { AttachmentsPanel } from "../tasks/attachments-panel.tsx";
import { addDependency, type Task } from "../tasks/commands.ts";
import {
  canDropDependency,
  canStartDependencyDrag,
  DEPENDENCY_DRAG_MIME,
  dependencyDropCall,
} from "../tasks/dependency-drag.ts";
import { dependencyDragInteraction } from "../tasks/dependency-drag-interactions.ts";
import { listSignals } from "../tasks/list-signals.ts";
import {
  type ListContext,
  type RowProps,
  rowPropsFor,
  sameRowProps,
} from "../tasks/row-props.ts";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { TaskList } from "../tasks/task-list.tsx";
import { SharedRowMenuItems } from "../tasks/task-row-actions.tsx";
import { idleWriteState } from "../tasks/task-write.ts";
import {
  canOpenAttachment,
  canOpenAttachmentLink,
  canRevealAttachment,
  createAttachmentDesktopController,
} from "../tasks/use-attachment-desktop.ts";
import { createDependencyDragController } from "../tasks/use-dependency-drag.ts";
import { profileDiscoveryInteraction } from "./profile-lifecycle-interactions.ts";
import { SnapshotDetailCard, SnapshotListView } from "./snapshot-dialogs.tsx";
import { snapshotInteraction } from "./snapshot-interactions.ts";
import { SnapshotSettings } from "./snapshot-settings.tsx";
import { createDiscoveryShowController } from "./use-discovery-show.ts";
import { createSnapshotRevealController } from "./use-snapshot-reveal.ts";

function makeProfiler() {
  const events: DiagnosticEvent[] = [];
  const profiler = createClientProfiler({
    run: {
      run_id: DiagnosticRunId.make(crypto.randomUUID()),
      process_role: "electron.renderer",
      build_id: "dev",
      contract_id: "unknown",
      mode: "unknown",
      input_kind: "unknown",
      workload: "unknown",
    },
    observe: (event) => events.push(event),
  });
  return {
    profiler,
    events,
    endsFor(subtype: string) {
      return events.filter(
        (
          event,
        ): event is Extract<
          DiagnosticEvent,
          { readonly name: "ui.action.ended" }
        > =>
          event.name === "ui.action.ended" &&
          event.category.subtype === subtype,
      );
    },
    commitsFor(subtype: string) {
      return events.filter(
        (
          event,
        ): event is Extract<
          DiagnosticEvent,
          { readonly name: "ui.result.committed" }
        > =>
          event.name === "ui.result.committed" &&
          event.category.subtype === subtype,
      );
    },
  };
}

function deferredPromise<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const pWork = "work" as ProfileId;
const pHome = "home" as ProfileId;
const tA = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111" as Task["id"];
const tB = "5c1f3a7e-0b1c-4d2e-9a3b-222222222222" as Task["id"];
const tC = "5c1f3a7e-0b1c-4d2e-9a3b-333333333333" as Task["id"];
const ver = (n: number) => n as Task["version"];

function makeSnapshot(
  profileId: ProfileId,
  tasks: readonly Task[],
  edges: ReadonlyArray<readonly [Task["id"], Task["id"]]> = [],
): ProfileSnapshot {
  const dependencies = new Map(
    edges.map(([dependent_id, blocker_id], index) => [
      `${index}`,
      { profile_id: profileId, dependent_id, blocker_id },
    ]),
  );
  return {
    profile_id: profileId,
    through: { generation: "G1", seq: 10 },
    tasks: new Map(tasks.map((task) => [task.id, task])),
    dependencies,
    graph: new Map(),
    catalog: {
      profile: {
        id: profileId,
        name: profileId,
        created_at: "",
        updated_at: "",
      },
      projects: [],
      tags: [],
      counts: {
        all: tasks.length,
        today: 0,
        overdue: 0,
        scheduled: 0,
        inbox: 0,
      },
      views: {
        all: [{ name: "All", task_ids: tasks.map((t) => t.id) }],
        today: [
          { name: "Overdue", task_ids: [] },
          { name: "Due today", task_ids: [] },
          { name: "Scheduled today", task_ids: [] },
        ],
        overdue: [{ name: "Overdue", task_ids: [] }],
        scheduled: [{ name: "Scheduled", task_ids: [] }],
        inbox: [{ name: "Inbox", task_ids: [] }],
      },
      dependency_order: tasks.map((t) => t.id),
      lightest_first: tasks.map((t) => t.id),
    },
  } as unknown as ProfileSnapshot;
}

it("emits I03 discoveryShow receipts across local, cross-profile success/failure, and one-shot supersede/unmount", () => {
  expect(profileDiscoveryInteraction.discoveryShow).toEqual({
    inventory_id: "I03",
    subtype: "discoveryShow",
  });

  const { profiler, endsFor, commitsFor } = makeProfiler();
  const ctrl = createDiscoveryShowController(profiler, () => false);
  const taskA = fixtureTask({ id: tA, profile_id: pHome, title: "Alpha" });
  const homeSnap = makeSnapshot(pHome, [taskA]);
  const emptyHomeSnap = makeSnapshot(pHome, []);

  ctrl.begin({
    profileId: pHome,
    taskId: tA,
    event: undefined,
    crossProfile: true,
  });
  let measured = 0;
  ctrl.settleCrossProfile(
    {
      kind: "choosing",
      profiles: [],
      loading: true,
      signingOut: false,
    } as never,
    () => {
      measured += 1;
    },
  );
  expect(measured).toBe(0);
  ctrl.settleCrossProfile(
    { kind: "profile", snapshot: homeSnap, profiles: [] } as never,
    () => {
      measured += 1;
    },
  );
  expect(measured).toBe(1);

  ctrl.begin({
    profileId: pHome,
    taskId: tA,
    event: undefined,
    crossProfile: true,
  });
  ctrl.settleCrossProfile(
    { kind: "profile", snapshot: emptyHomeSnap, profiles: [] } as never,
    () => {
      measured += 1;
    },
  );
  expect(measured).toBe(2);

  ctrl.begin({
    profileId: pWork,
    taskId: tB,
    event: undefined,
    crossProfile: false,
  });
  ctrl.flushLocal(() => {
    measured += 1;
  });
  expect(measured).toBe(3);

  ctrl.begin({
    profileId: pHome,
    taskId: tA,
    event: undefined,
    crossProfile: true,
  });
  ctrl.begin({
    profileId: pHome,
    taskId: tB,
    event: undefined,
    crossProfile: true,
  });
  ctrl.dispose();
  ctrl.dispose();

  expect(
    commitsFor("discoveryShow").map((e) => (e as { outcome: string }).outcome),
  ).toEqual(["completed", "failed", "completed"]);
  expect(
    endsFor("discoveryShow").map((e) => (e as { outcome: string }).outcome),
  ).toEqual(["completed", "failed", "completed", "superseded", "superseded"]);
});

it("emits I18 openAttachment/revealAttachment receipts, enforces missing/link/read-only rules, and fences async completion", async () => {
  expect(attachmentInteraction.openAttachment).toEqual({
    inventory_id: "I18",
    subtype: "openAttachment",
  });
  expect(attachmentInteraction.revealAttachment).toEqual({
    inventory_id: "I18",
    subtype: "revealAttachment",
  });

  const fileAtt = {
    id: "att-file",
    kind: "file",
    path: "/scratch/attachments/spec.pdf",
    name: "spec.pdf",
    exists: true,
    added_at: "2026-11-21T00:00:00Z",
  } as const;
  const missingAtt = {
    id: "att-missing",
    kind: "image",
    path: "/scratch/attachments/gone.png",
    name: "gone.png",
    exists: false,
    added_at: "2026-11-21T00:00:00Z",
  } as const;
  const goodLink = {
    id: "att-link-ok",
    kind: "link",
    url: "https://example.com/spec",
    added_at: "2026-11-21T00:00:00Z",
  } as const;
  const credLink = {
    id: "att-link-cred",
    kind: "link",
    url: "https://user:pass@example.com/secret",
    added_at: "2026-11-21T00:00:00Z",
  } as const;
  const mailLink = {
    id: "att-link-mail",
    kind: "link",
    url: "mailto:owner@example.com",
    added_at: "2026-11-21T00:00:00Z",
  } as const;

  expect(canOpenAttachmentLink(goodLink.url)).toBe(true);
  expect(canOpenAttachmentLink(credLink.url)).toBe(false);
  expect(canOpenAttachmentLink(mailLink.url)).toBe(false);

  const calls: string[] = [];
  const deferred = deferredPromise<{ readonly ok: true }>();
  const desktop: DesktopShellBridge = {
    openAttachment: async (input) => {
      calls.push(`open:${input.kind}`);
      if (input.kind === "file") return { ok: true };
      return { ok: false, code: "failed", message: "Could not open." };
    },
    revealAttachment: async (input) => {
      calls.push(`reveal:${input.kind}`);
      return deferred.promise;
    },
    revealSnapshot: async () => ({ ok: true }),
  };

  expect(canOpenAttachment(fileAtt as never, desktop)).toBe(true);
  expect(canRevealAttachment(fileAtt as never, desktop)).toBe(true);
  expect(canOpenAttachment(missingAtt as never, desktop)).toBe(false);
  expect(canRevealAttachment(missingAtt as never, desktop)).toBe(false);
  expect(canOpenAttachment(goodLink as never, desktop)).toBe(true);
  expect(canRevealAttachment(goodLink as never, desktop)).toBe(false);
  expect(canOpenAttachment(credLink as never, desktop)).toBe(false);

  const { profiler, endsFor, commitsFor } = makeProfiler();
  const ctrl = createAttachmentDesktopController({
    getDesktop: () => desktop,
    getProfiler: () => profiler,
    compactNow: () => false,
    onStateChange: () => {},
  });

  await ctrl.open(fileAtt as never, undefined);
  ctrl.flushLayout(() => {});
  await ctrl.open(goodLink as never, undefined);
  ctrl.flushLayout(() => {});
  expect(ctrl.rowProps(goodLink as never).error).toBe("Could not open.");

  // When a previously present file disappears on disk, openAttachment's not_found marks missing and disables Open/Reveal.
  const transientFile = {
    id: "att-transient",
    kind: "file",
    path: "/scratch/attachments/vanished.txt",
    added_at: "2026-11-21T00:00:00Z",
  } as const;
  const ctrlMissing = createAttachmentDesktopController({
    getDesktop: () => ({
      openAttachment: async () => ({
        ok: false,
        code: "not_found",
        message: "File no longer exists.",
      }),
      revealAttachment: async () => ({ ok: true }),
      revealSnapshot: async () => ({ ok: true }),
    }),
    getProfiler: () => profiler,
    compactNow: () => false,
    onStateChange: () => {},
  });
  await ctrlMissing.open(transientFile as never, undefined);
  ctrlMissing.flushLayout(() => {});
  expect(ctrlMissing.rowProps(transientFile as never).missing).toBe(true);
  expect(ctrlMissing.rowProps(transientFile as never).canOpen).toBe(false);
  expect(ctrlMissing.rowProps(transientFile as never).canReveal).toBe(false);

  const pendingReveal = ctrl.reveal(fileAtt as never, undefined);
  ctrl.resetScope();
  deferred.resolve({ ok: true });
  await pendingReveal;
  ctrl.flushLayout(() => {});

  expect(calls).toEqual(["open:file", "open:link", "reveal:file"]);
  expect(
    commitsFor("openAttachment").map((e) => ({
      outcome: (e as { outcome: string }).outcome,
      stage: (e as { render_stage: string }).render_stage,
    })),
  ).toEqual([
    { outcome: "completed", stage: "layout_complete" },
    { outcome: "failed", stage: "layout_complete" },
    { outcome: "failed", stage: "layout_complete" },
  ]);
  expect(
    endsFor("openAttachment").map((e) => (e as { outcome: string }).outcome),
  ).toEqual(["completed", "failed", "failed"]);
  expect(
    endsFor("revealAttachment").map((e) => (e as { outcome: string }).outcome),
  ).toEqual(["superseded"]);

  const missingHtml = renderToStaticMarkup(
    <dl>
      <AttachmentRow
        attachment={missingAtt as never}
        index={0}
        reveal={false}
        canInteract={false}
        busy={false}
        isLoadingPreview={false}
        isEditingLabel={false}
        labelDraft=""
        onLabelDraftChange={() => {}}
        onTogglePreview={() => {}}
        onToggleEditLabel={() => {}}
        onSaveLabel={() => {}}
        onCancelEditLabel={() => {}}
        onDetach={() => {}}
        desktop={ctrl.rowProps(missingAtt as never)}
      />
      <AttachmentRow
        attachment={fileAtt as never}
        index={1}
        reveal={false}
        canInteract={false}
        busy={false}
        isLoadingPreview={false}
        isEditingLabel={false}
        labelDraft=""
        onLabelDraftChange={() => {}}
        onTogglePreview={() => {}}
        onToggleEditLabel={() => {}}
        onSaveLabel={() => {}}
        onCancelEditLabel={() => {}}
        onDetach={() => {}}
        desktop={ctrl.rowProps(fileAtt as never)}
      />
    </dl>,
  );
  expect(missingHtml).toContain('data-testid="missing-attachment-att-missing"');
  expect(missingHtml).toMatch(
    /data-testid="open-attachment-att-missing"[^>]*disabled=""/,
  );
  expect(missingHtml).toMatch(
    /data-testid="reveal-attachment-att-missing"[^>]*disabled=""/,
  );
  // Read-only safe: existing attachment stays openable/revealable when canInteract is false!
  expect(missingHtml).not.toMatch(
    /data-testid="open-attachment-att-file"[^>]*disabled=""/,
  );
  expect(missingHtml).not.toMatch(
    /data-testid="reveal-attachment-att-file"[^>]*disabled=""/,
  );
});

it("emits I26 revealSnapshot receipts, allows read-only reveal in SSR, and supersedes on reset/dispose", async () => {
  expect(snapshotInteraction.revealSnapshot).toEqual({
    inventory_id: "I26",
    subtype: "revealSnapshot",
  });

  const snap = {
    id: "11111111-1111-4111-8111-111111111111",
    created_at: "2030-01-01T00:00:00.000Z",
    schema_version: 2,
    seq: 12,
    size: 4096,
    reason: "daily",
    sha256: "a".repeat(64),
    path: "/scratch/snapshots/11111111-1111-4111-8111-111111111111.sqlite",
    task_counts: [],
  } as unknown as SnapshotManifest;

  const { profiler, endsFor, commitsFor } = makeProfiler();
  let succeed = true;
  const ctrl = createSnapshotRevealController({
    getDesktop: () => ({
      openAttachment: async () => ({ ok: true }),
      revealAttachment: async () => ({ ok: true }),
      revealSnapshot: async () =>
        succeed
          ? { ok: true }
          : { ok: false, code: "not_found", message: "Missing snapshot file." },
    }),
    getProfiler: () => profiler,
    getCompact: () => false,
    onStateChange: () => {},
  });

  await ctrl.reveal(snap, undefined);
  ctrl.flushLayout(() => {});
  expect(ctrl.error).toBeUndefined();

  succeed = false;
  await ctrl.reveal(snap, undefined);
  ctrl.flushLayout(() => {});
  expect(ctrl.error).toBe("Missing snapshot file.");
  ctrl.dispose();

  expect(
    commitsFor("revealSnapshot").map((e) => ({
      outcome: (e as { outcome: string }).outcome,
      stage: (e as { render_stage: string }).render_stage,
    })),
  ).toEqual([
    { outcome: "completed", stage: "layout_complete" },
    { outcome: "failed", stage: "layout_complete" },
  ]);
  expect(
    endsFor("revealSnapshot").map((e) => (e as { outcome: string }).outcome),
  ).toEqual(["completed", "failed"]);

  const ssrHtml = renderToStaticMarkup(
    <SnapshotSettings
      session={
        {
          listSnapshots: async () => ({ kind: "aborted" }),
        } as unknown as DesktopSession
      }
      bridge={{
        desktop: {
          openAttachment: async () => ({ ok: true }),
          revealAttachment: async () => ({ ok: true }),
          revealSnapshot: async () => ({ ok: true }),
        },
      }}
      canWrite={false}
      initial={{ status: "ready", snapshots: [snap], detail: snap }}
    />,
  );
  expect(ssrHtml).toContain(`data-testid="snapshot-reveal-${snap.id}"`);
  expect(ssrHtml).toContain('data-testid="snapshot-detail-reveal"');
  expect(ssrHtml).not.toMatch(
    new RegExp(`data-testid="snapshot-reveal-${snap.id}"[^>]*disabled=""`),
  );

  const listHtml = renderToStaticMarkup(
    <SnapshotListView
      snapshots={[snap]}
      adminDisabled={false}
      reveal={{ canReveal: true, onReveal: () => {} }}
      onShow={() => {}}
      onPreviewRestore={() => {}}
    />,
  );
  expect(listHtml).toContain("Reveal daily in Finder");

  const cardHtml = renderToStaticMarkup(
    <SnapshotDetailCard
      manifest={snap}
      reveal={{ canReveal: true, onReveal: () => {} }}
      onClose={() => {}}
    />,
  );
  expect(cardHtml).toContain('data-testid="snapshot-detail-reveal"');
});

it("implements I22 dependencyDrag/dependencyDrop with source-blocks-target, drawn Version-seen, cycle/self guards, and P1 569ddbd0 row memo isolation", () => {
  expect(dependencyDragInteraction).toEqual({
    drag: { inventory_id: "I22", subtype: "dependencyDrag" },
    drop: { inventory_id: "I22", subtype: "dependencyDrop" },
  });

  const taskA = fixtureTask({
    id: tA,
    profile_id: pWork,
    title: "Blocker A",
    version: ver(3),
  });
  const taskB_drawn = fixtureTask({
    id: tB,
    profile_id: pWork,
    title: "Target B",
    version: ver(7),
  });
  const taskB_live = fixtureTask({
    id: tB,
    profile_id: pWork,
    title: "Target B",
    version: ver(12),
  });
  const taskC = fixtureTask({
    id: tC,
    profile_id: pWork,
    title: "Linked C",
    version: ver(2),
  });

  const snapshot = makeSnapshot(
    pWork,
    [taskA, taskB_live, taskC],
    [
      [tC, tA],
      [tA, tB],
    ],
  );
  const byId = new Map([
    [tA, taskA],
    [tB, taskB_drawn],
    [tC, taskC],
  ]);

  // Reverse cycle (`tA` already depends on `tB`) and existing edge (`tC` already depends on `tA`) and self-drop are refused.
  expect(
    canDropDependency(tA, taskA, snapshot, {
      canWrite: true,
      pending: false,
      writeState: idleWriteState,
    }),
  ).toMatchObject({ ok: false, reason: "self" });
  expect(
    canDropDependency(tA, taskC, snapshot, {
      canWrite: true,
      pending: false,
      writeState: idleWriteState,
    }),
  ).toMatchObject({ ok: false, reason: "already_linked" });
  expect(
    canDropDependency(tA, taskB_drawn, snapshot, {
      canWrite: true,
      pending: false,
      writeState: idleWriteState,
    }),
  ).toMatchObject({ ok: false, reason: "reverse_cycle" });
  expect(
    canStartDependencyDrag(taskA, {
      canWrite: false,
      pending: false,
      writeState: idleWriteState,
    }),
  ).toBe(false);
  expect(
    canDropDependency(tA, taskC, makeSnapshot(pWork, [taskA, taskC]), {
      canWrite: false,
      pending: false,
      writeState: idleWriteState,
    }),
  ).toMatchObject({ ok: false, reason: "unavailable" });

  // Clean snapshot where `tA` can block `tB`: verify `dependencyDropCall` uses `drawnTarget` as dependent, `sourceId` as blocker, and drawn v7!
  const cleanSnapshot = makeSnapshot(pWork, [taskA, taskB_live, taskC], []);
  let sentRequest:
    | {
        params: { task: string };
        payload: { blocker_id: string; from_version: number };
      }
    | undefined;
  const fakeApi = {
    tasks: {
      depend: (req: typeof sentRequest) => {
        sentRequest = req;
        return undefined;
      },
    },
  };
  dependencyDropCall(tA, taskB_drawn)(fakeApi as never, pWork);
  expect(sentRequest).toEqual({
    params: { profile: pWork, task: tB },
    payload: { blocker_id: tA, from_version: 7 },
  });
  // Sanity against addDependency directly
  addDependency(tB, tA, ver(7))(fakeApi as never, pWork);

  const { profiler, endsFor, commitsFor } = makeProfiler();
  const submittedCalls: Array<{
    taskId: Task["id"];
    version: number;
    subtype: string;
  }> = [];
  const ctrl = createDependencyDragController({
    getSnapshot: () => cleanSnapshot,
    getById: () => byId,
    getCanWrite: () => true,
    getPending: () => new Set(),
    getWriteState: () => idleWriteState,
    getProfiler: () => profiler,
    submitWrite: (task, _call, category) => {
      submittedCalls.push({
        taskId: task.id,
        version: task.version,
        subtype: category.subtype,
      });
      return true;
    },
    onStateChange: () => {},
  });

  const previousMatchMedia = (globalThis as { matchMedia?: typeof matchMedia })
    .matchMedia;
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  try {
    expect(ctrl.startDrag(taskA, "pointer", undefined)).toBe(true);
    ctrl.flushDragLayout(() => {});
    expect(ctrl.activeDragId).toBe(tA);

    // Rejects foreign file drop while pointer/keyboard drag is active.
    expect(
      ctrl.dropOnTarget(taskB_drawn, new Event("drop"), null, {
        types: ["Files"],
        getData: () => "",
      }),
    ).toBe(false);

    expect(ctrl.startDrag(taskA, "keyboard", undefined)).toBe(true);
    ctrl.flushDragLayout(() => {});
    expect(
      ctrl.dropOnTarget(taskB_drawn, new Event("drop"), null, {
        types: [DEPENDENCY_DRAG_MIME],
        getData: () => tA,
      }),
    ).toBe(true);
    expect(submittedCalls).toEqual([
      { taskId: tB, version: 7, subtype: "dependencyDrop" },
    ]);
    expect(commitsFor("dependencyDrag")).toHaveLength(2);
    expect(
      endsFor("dependencyDrag").map((e) => (e as { outcome: string }).outcome),
    ).toEqual(["completed", "completed"]);

    // Supersedes on cancel/dispose before layout commits.
    ctrl.startDrag(taskA, "keyboard", undefined);
    ctrl.cancelDrag();
    expect(endsFor("dependencyDrag").at(-1)).toMatchObject({
      outcome: "superseded",
    });
  } finally {
    if (previousMatchMedia === undefined) {
      delete (globalThis as { matchMedia?: typeof matchMedia }).matchMedia;
    } else {
      globalThis.matchMedia = previousMatchMedia;
    }
  }

  // Memoization isolation check across multiple rows (`P1 569ddbd0`).
  const noop = () => undefined;
  const ctxBase: ListContext = {
    signals: listSignals(cleanSnapshot),
    selected: undefined,
    pending: new Set(),
    canWrite: true,
    writeStateFor: () => idleWriteState,
    menuTaskId: undefined,
    copyTaskId: undefined,
    copyMessageFor: () => undefined,
    copyStatus: { current: null },
    open: noop,
    submitWrite: () => true,
    copyId: noop,
    onMenuClick: noop,
    onMenuKeyDown: noop,
    canDragFor: (t) => t.status === "open",
    draggingTaskId: undefined,
    dropTargetTaskId: undefined,
    onDragStart: noop,
    onDragOver: noop,
    onDragLeave: noop,
    onDrop: noop,
    onDragEnd: noop,
  };
  const propsBefore = [taskA, taskB_live, taskC].map((t) =>
    rowPropsFor(t, ctxBase),
  );
  const ctxDragHover: ListContext = {
    ...ctxBase,
    draggingTaskId: tA,
    dropTargetTaskId: tB,
  };
  const propsDuring = [taskA, taskB_live, taskC].map((t) =>
    rowPropsFor(t, ctxDragHover),
  );
  const changedIds = propsDuring
    .filter((next, i) => !sameRowProps(propsBefore[i] as RowProps, next))
    .map((p) => p.task.id);
  expect(changedIds).toEqual([tA, tB]);

  const listHtml = renderToStaticMarkup(
    <TaskList
      result={{
        kind: "catalog",
        cursor: "initial/1" as never,
        typedWords: [],
        groups: [{ name: "P1", task_ids: [tA, tB, tC] }],
        tasks: [taskA, taskB_drawn, taskC],
        counts: { all: 3, today: 0, overdue: 0, scheduled: 0, inbox: 0 },
      }}
      snapshot={cleanSnapshot}
      selected={undefined}
      pending={new Set()}
      canWrite={true}
      bridge={{ copyText: async () => {} } as unknown as DesktopBridge}
      session={
        { submitTaskIntent: () => undefined } as unknown as DesktopSession
      }
      open={() => {}}
    />,
  );
  expect(listHtml).toContain('draggable="true"');

  // SharedRowMenu keyboard parity: renders Start / Drop / Cancel dependency drag items cleanly.
  const startMenuHtml = renderToStaticMarkup(
    <Menu open={true} onOpenChange={() => {}}>
      <MenuContent>
        <SharedRowMenuItems
          payload={taskA}
          open={true}
          copyMessage={undefined}
          onCopy={() => {}}
          drag={{
            activeSource: undefined,
            canStart: () => true,
            canDrop: () => false,
            onStart: () => {},
            onDrop: () => {},
            onCancel: () => {},
          }}
        />
      </MenuContent>
    </Menu>,
  );
  expect(startMenuHtml).toContain("Start dependency drag");

  const dropMenuHtml = renderToStaticMarkup(
    <Menu open={true} onOpenChange={() => {}}>
      <MenuContent>
        <SharedRowMenuItems
          payload={taskB_drawn}
          open={true}
          copyMessage={undefined}
          onCopy={() => {}}
          drag={{
            activeSource: taskA,
            canStart: () => true,
            canDrop: () => true,
            onStart: () => {},
            onDrop: () => {},
            onCancel: () => {},
          }}
        />
      </MenuContent>
    </Menu>,
  );
  expect(dropMenuHtml).toContain("Drop");
  expect(dropMenuHtml).toContain("Blocker A");
  expect(dropMenuHtml).toContain("Cancel dependency drag");
});

it("strictly ends every started interaction handle exactly once across re-trigger, reset, late settlement, and unmount", async () => {
  type HandleStats = { endCalls: number; outcomes: string[]; commits: number };
  const handles: HandleStats[] = [];
  const spyProfiler = {
    startInteraction: () => {
      const stats: HandleStats = { endCalls: 0, outcomes: [], commits: 0 };
      handles.push(stats);
      return {
        request: () => ({}),
        resultCommitted: () => {
          stats.commits += 1;
        },
        end: (outcome: string) => {
          stats.endCalls += 1;
          stats.outcomes.push(outcome);
        },
      };
    },
  } as unknown as ReturnType<typeof createClientProfiler>;

  // 1. useDiscoveryShow: re-trigger + double dispose
  const disc = createDiscoveryShowController(spyProfiler, () => false);
  disc.begin({
    profileId: pHome,
    taskId: tA,
    event: undefined,
    crossProfile: true,
  });
  disc.begin({
    profileId: pHome,
    taskId: tB,
    event: undefined,
    crossProfile: true,
  });
  disc.dispose();
  disc.dispose();

  // 2. useAttachmentDesktop: re-trigger while pending, resetScope with unflushed receipt, dispose while pending + unflushed
  const d1 = deferredPromise<{ readonly ok: true }>();
  const d2 = deferredPromise<{ readonly ok: true }>();
  const d3 = deferredPromise<{ readonly ok: true }>();
  const responses = [d1.promise, d2.promise, d3.promise];
  const fileAtt = {
    id: "att-1",
    kind: "file",
    path: "/scratch/attachments/a.txt",
    added_at: "2026-11-21T00:00:00Z",
  } as never;
  const attCtrl = createAttachmentDesktopController({
    getDesktop: () => ({
      openAttachment: async () =>
        responses.shift() ?? Promise.resolve({ ok: true }),
      revealAttachment: async () => ({ ok: true }),
      revealSnapshot: async () => ({ ok: true }),
    }),
    getProfiler: () => spyProfiler,
    compactNow: () => false,
    onStateChange: () => {},
  });
  const p1 = attCtrl.open(fileAtt, undefined);
  const p2 = attCtrl.open(fileAtt, undefined);
  d1.resolve({ ok: true });
  d2.resolve({ ok: true });
  await Promise.all([p1, p2]);
  // Handle #2 settled cleanly into pendingReceipts, not flushed before resetScope:
  attCtrl.resetScope();
  const p3 = attCtrl.open(fileAtt, undefined);
  attCtrl.dispose();
  attCtrl.dispose();
  d3.resolve({ ok: true });
  await p3;
  attCtrl.flushLayout(() => {});

  // 3. useSnapshotReveal: re-trigger while pending, resetScope with unflushed receipt, dispose while pending
  const s1 = deferredPromise<{ readonly ok: true }>();
  const s2 = deferredPromise<{ readonly ok: true }>();
  const s3 = deferredPromise<{ readonly ok: true }>();
  const snapResponses = [s1.promise, s2.promise, s3.promise];
  const snap = {
    id: "11111111-1111-4111-8111-111111111111",
    created_at: "2030-01-01T00:00:00.000Z",
    schema_version: 2,
    seq: 1,
    size: 100,
    reason: "daily",
    sha256: "a".repeat(64),
    path: "/scratch/snapshots/11111111-1111-4111-8111-111111111111.sqlite",
    task_counts: [],
  } as unknown as SnapshotManifest;
  const snapCtrl = createSnapshotRevealController({
    getDesktop: () => ({
      openAttachment: async () => ({ ok: true }),
      revealAttachment: async () => ({ ok: true }),
      revealSnapshot: async () =>
        snapResponses.shift() ?? Promise.resolve({ ok: true }),
    }),
    getProfiler: () => spyProfiler,
    getCompact: () => false,
    onStateChange: () => {},
  });
  const sp1 = snapCtrl.reveal(snap, undefined);
  const sp2 = snapCtrl.reveal(snap, undefined);
  s1.resolve({ ok: true });
  s2.resolve({ ok: true });
  await Promise.all([sp1, sp2]);
  snapCtrl.resetScope();
  const sp3 = snapCtrl.reveal(snap, undefined);
  snapCtrl.dispose();
  snapCtrl.dispose();
  s3.resolve({ ok: true });
  await sp3;
  snapCtrl.flushLayout(() => {});

  // 4. useDependencyDrag: re-drag + cancel + dispose
  const previousMatchMedia = (globalThis as { matchMedia?: typeof matchMedia })
    .matchMedia;
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  try {
    const taskA = fixtureTask({ id: tA, profile_id: pWork, title: "A" });
    const dragCtrl = createDependencyDragController({
      getSnapshot: () => makeSnapshot(pWork, [taskA]),
      getById: () => new Map([[tA, taskA]]),
      getCanWrite: () => true,
      getPending: () => new Set(),
      getWriteState: () => idleWriteState,
      getProfiler: () => spyProfiler,
      submitWrite: () => true,
      onStateChange: () => {},
    });
    dragCtrl.startDrag(taskA, "pointer", undefined);
    dragCtrl.startDrag(taskA, "pointer", undefined);
    dragCtrl.cancelDrag();
    dragCtrl.dispose();
  } finally {
    if (previousMatchMedia === undefined) {
      delete (globalThis as { matchMedia?: typeof matchMedia }).matchMedia;
    } else {
      globalThis.matchMedia = previousMatchMedia;
    }
  }

  expect(handles.length).toBe(10);
  for (const [index, handle] of handles.entries()) {
    expect(
      handle.endCalls,
      `handle ${index} ended ${handle.endCalls} times`,
    ).toBe(1);
    expect(handle.outcomes, `handle ${index}`).toEqual(["superseded"]);
    expect(handle.commits, `handle ${index}`).toBe(0);
  }
});

it("keeps Snapshot reveal and Attachment open/reveal alive across React <StrictMode> mount -> dispose -> activate remount", async () => {
  const { profiler, endsFor, commitsFor } = makeProfiler();

  // 1. Snapshot Reveal across StrictMode double-invoke (mount -> dispose -> activate)
  const pendingSnap = deferredPromise<{ readonly ok: true }>();
  let snapSettledOnce = false;
  const snap = {
    id: "11111111-1111-4111-8111-111111111111",
    created_at: "2030-01-01T00:00:00.000Z",
    schema_version: 2,
    seq: 1,
    size: 100,
    reason: "daily",
    sha256: "a".repeat(64),
    path: "/scratch/snapshots/11111111-1111-4111-8111-111111111111.sqlite",
    task_counts: [],
  } as unknown as SnapshotManifest;
  const snapCtrl = createSnapshotRevealController({
    getDesktop: () => ({
      openAttachment: async () => ({ ok: true }),
      revealAttachment: async () => ({ ok: true }),
      revealSnapshot: async () => {
        if (!snapSettledOnce) {
          snapSettledOnce = true;
          return pendingSnap.promise;
        }
        return { ok: true };
      },
    }),
    getProfiler: () => profiler,
    getCompact: () => false,
    onStateChange: () => {},
  });

  snapCtrl.activate();
  const inFlightSnap = snapCtrl.reveal(snap, undefined);
  expect(snapCtrl.revealingId).toBe(snap.id);
  snapCtrl.dispose();
  expect(snapCtrl.revealingId).toBeUndefined();
  pendingSnap.resolve({ ok: true });
  await inFlightSnap;

  // Remount #2 under StrictMode re-activates the persistent controller.
  snapCtrl.activate();
  await snapCtrl.reveal(snap, undefined);
  snapCtrl.flushLayout(() => {});
  expect(commitsFor("revealSnapshot")).toHaveLength(1);
  expect(
    endsFor("revealSnapshot").map((e) => (e as { outcome: string }).outcome),
  ).toEqual(["superseded", "completed"]);

  // 2. Attachment Open & Reveal across StrictMode double-invoke (mount -> dispose -> activate)
  const pendingOpen = deferredPromise<{ readonly ok: true }>();
  let openCount = 0;
  const fileAtt = {
    id: "att-strict",
    kind: "file",
    path: "/scratch/attachments/strict.txt",
    name: "strict.txt",
    added_at: "2026-11-21T00:00:00Z",
  } as const;
  const attCtrl = createAttachmentDesktopController({
    getDesktop: () => ({
      openAttachment: async () => {
        openCount += 1;
        return openCount === 1 ? pendingOpen.promise : { ok: true };
      },
      revealAttachment: async () => ({ ok: true }),
      revealSnapshot: async () => ({ ok: true }),
    }),
    getProfiler: () => profiler,
    compactNow: () => false,
    onStateChange: () => {},
  });

  attCtrl.activate();
  const inFlightAtt = attCtrl.open(fileAtt as never, undefined);
  expect(attCtrl.rowProps(fileAtt as never).busyAction).toBe("open");
  attCtrl.dispose();
  expect(attCtrl.rowProps(fileAtt as never).busyAction).toBeUndefined();
  pendingOpen.resolve({ ok: true });
  await inFlightAtt;

  // Remount #2 under StrictMode: openAttachment and revealAttachment must remain alive.
  attCtrl.activate();
  await attCtrl.open(fileAtt as never, undefined);
  attCtrl.flushLayout(() => {});
  await attCtrl.reveal(fileAtt as never, undefined);
  attCtrl.flushLayout(() => {});

  expect(commitsFor("openAttachment")).toHaveLength(1);
  expect(
    endsFor("openAttachment").map((e) => (e as { outcome: string }).outcome),
  ).toEqual(["superseded", "completed"]);
  expect(commitsFor("revealAttachment")).toHaveLength(1);
  expect(
    endsFor("revealAttachment").map((e) => (e as { outcome: string }).outcome),
  ).toEqual(["completed"]);

  // 3. StrictMode SSR wrapping SnapshotSettings & AttachmentsPanel keeps Reveal/Open active.
  const desktopBridge: DesktopShellBridge = {
    openAttachment: async () => ({ ok: true }),
    revealAttachment: async () => ({ ok: true }),
    revealSnapshot: async () => ({ ok: true }),
  };
  const taskA = fixtureTask({
    id: tA,
    profile_id: pWork,
    title: "Strict task",
    attachments: [fileAtt] as never,
  });
  const strictHtml = renderToStaticMarkup(
    <StrictMode>
      <SnapshotSettings
        session={
          {
            listSnapshots: async () => ({ kind: "aborted" }),
          } as unknown as DesktopSession
        }
        bridge={{ desktop: desktopBridge }}
        canWrite={false}
        initial={{ status: "ready", snapshots: [snap] }}
      />
      <AttachmentsPanel
        editing={{
          session: {
            submitTaskIntent: () => undefined,
          } as unknown as DesktopSession,
          snapshot: makeSnapshot(pWork, [taskA]),
          task: taskA,
          canWrite: false,
          busy: false,
          desktop: desktopBridge,
        }}
        reveal={false}
      />
    </StrictMode>,
  );
  expect(strictHtml).toContain(`data-testid="snapshot-reveal-${snap.id}"`);
  expect(strictHtml).toContain('data-testid="open-attachment-att-strict"');
  expect(strictHtml).toContain('data-testid="reveal-attachment-att-strict"');
  expect(strictHtml).not.toMatch(
    /data-testid="open-attachment-att-strict"[^>]*disabled=""/,
  );
  expect(strictHtml).not.toMatch(
    /data-testid="reveal-attachment-att-strict"[^>]*disabled=""/,
  );
});
