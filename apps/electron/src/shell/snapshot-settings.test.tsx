import { expect, it } from "@effect/vitest";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopSession } from "../App.tsx";
import type {
  SnapshotManifest,
  SnapshotPruneReport,
  SnapshotRestoreReport,
} from "../session/session-snapshots.ts";
import { Shell } from "./shell.tsx";
import {
  SnapshotDetailCard,
  SnapshotListView,
  SnapshotPruneDialog,
  SnapshotRestoreDialog,
} from "./snapshot-dialogs.tsx";
import {
  SnapshotSettings,
  type SnapshotSettingsInitialState,
} from "./snapshot-settings.tsx";
import { dismissRestoreDialog } from "./snapshot-state.ts";

const id1 = "11111111-1111-4111-8111-111111111111" as SnapshotManifest["id"];
const id2 = "22222222-2222-4222-8222-222222222222" as SnapshotManifest["id"];

const snapOld = {
  id: id1,
  created_at: "2030-01-01T00:00:00.000Z",
  schema_version: 2,
  seq: 18,
  size: 4_096,
  reason: "daily",
  sha256: "a".repeat(64),
  path: "/private/var/todo/snapshots/1111.db",
  task_counts: [{ profile: "work", name: "Work", count: 4 }],
} as unknown as SnapshotManifest;

const snapNew = {
  id: id2,
  created_at: "2030-01-02T08:00:00.000Z",
  schema_version: 2,
  seq: 30,
  size: 8_192,
  reason: "pre-restore",
  sha256: "b".repeat(64),
  path: "/private/var/todo/snapshots/2222.db",
  task_counts: [
    { profile: "work", name: "Work", count: 6 },
    { profile: "home", name: "Home", count: 1 },
  ],
} as unknown as SnapshotManifest;

const mockSession = {
  listSnapshots: async () => ({ kind: "stale_scope" }),
} as unknown as DesktopSession;

function renderSettings(
  canWrite: boolean,
  initial?: SnapshotSettingsInitialState,
) {
  return renderToStaticMarkup(
    <SnapshotSettings
      session={mockSession}
      canWrite={canWrite}
      initial={initial}
    />,
  );
}

it("renders loading, offline banner, 403 non-Owner banner, error with Retry, and empty state", () => {
  expect(renderSettings(true, { status: "loading" })).toContain(
    "Loading Snapshots…",
  );

  const offline = renderSettings(false, { status: "ready", snapshots: [] });
  expect(offline).toContain("Offline (read only)");
  expect(offline).toMatch(
    /data-testid="snapshot-create-submit"[^>]*disabled=""/,
  );

  const forbidden = renderSettings(true, {
    status: "error",
    forbidden: true,
    error: "Forbidden",
  });
  expect(forbidden).toContain('data-testid="snapshot-forbidden-banner"');
  expect(forbidden).toMatch(
    /data-testid="snapshot-create-submit"[^>]*disabled=""/,
  );
  expect(forbidden).not.toContain(">Retry<");

  const failed = renderSettings(true, {
    status: "error",
    error: "Snapshot read failed",
  });
  expect(failed).toContain('role="alert"');
  expect(failed).toContain("Snapshot read failed");
  expect(failed).toContain(">Retry<");

  const empty = renderSettings(true, { status: "ready", snapshots: [] });
  expect(empty).toContain("No Snapshots yet.");
});

it("renders sorted Snapshot rows, details with HiddenValue path toggle, and reason errors", () => {
  const html = renderSettings(true, {
    status: "ready",
    snapshots: [snapOld, snapNew],
    lastSnapshotAt: snapNew.created_at,
    reasonError: "Reason must be at most 1000 characters.",
    detail: snapNew,
  });

  expect(html.indexOf(id2)).toBeLessThan(html.indexOf(id1));
  expect(html).toContain('data-kind="pre-change"');
  expect(html).toContain('data-kind="daily"');
  expect(html).toContain("7 Tasks");
  expect(html).toContain("4 Tasks");
  expect(html).toContain("Reason must be at most 1000 characters.");

  const listHtml = renderToStaticMarkup(
    <SnapshotListView
      snapshots={[snapNew, snapOld]}
      adminDisabled={false}
      onShow={() => {}}
      onPreviewRestore={() => {}}
    />,
  );
  expect(listHtml).toContain("7 Tasks");
  expect(listHtml).toContain("4 Tasks");
  expect(listHtml).not.toMatch(/seq \d+/u);

  const detailHtml = renderToStaticMarkup(
    <SnapshotDetailCard manifest={snapNew} onClose={() => {}} />,
  );
  expect(detailHtml).toContain('data-testid="snapshot-detail-card"');
  expect(detailHtml).toContain("Op log seq");
  expect(detailHtml).toContain(">30<");
  expect(detailHtml).toContain("b".repeat(64));
  expect(detailHtml).toContain('aria-label="Reveal Snapshot path"');
  expect(detailHtml).not.toContain("/private/var/todo/snapshots/2222.db");
  expect(detailHtml).toContain("Work (work): 6");
});

it("renders two-step Restore preview AlertDialog and Prune preview/apply controls", () => {
  const preview = {
    id: id1,
    dry_run: true,
    seq_before: 30,
    seq_after: 18,
    seq_delta: -12,
    task_counts: [{ profile: "work", name: "Work", before: 6, after: 4 }],
    safety_snapshot: null,
    generation: "gen-1",
  } as unknown as SnapshotRestoreReport;

  const writablePreview = renderToStaticMarkup(
    <SnapshotRestoreDialog
      target={snapOld}
      preview={preview}
      result={undefined}
      busy={false}
      canWrite={true}
      onCancel={() => {}}
      onDone={() => {}}
      onConfirm={() => {}}
    />,
  );
  expect(writablePreview).toContain('data-testid="snapshot-restore-dialog"');
  expect(writablePreview).toContain("30 -&gt; 18 (-12)");
  expect(writablePreview).toContain("Before restoring, Todo takes a");
  expect(writablePreview.match(/pre-restore/gu)).toHaveLength(1);
  expect(
    writablePreview.match(/Purged Task ids and credentials survive/gu),
  ).toHaveLength(1);
  expect(writablePreview).toContain("Cancel");
  expect(writablePreview).toContain('data-testid="snapshot-restore-confirm"');
  expect(writablePreview).not.toMatch(
    /data-testid="snapshot-restore-confirm"[^>]*disabled=""/,
  );

  const readonlyPreview = renderToStaticMarkup(
    <SnapshotRestoreDialog
      target={snapOld}
      preview={preview}
      result={undefined}
      busy={false}
      canWrite={false}
      onCancel={() => {}}
      onDone={() => {}}
      onConfirm={() => {}}
    />,
  );
  expect(readonlyPreview).toMatch(
    /data-testid="snapshot-restore-confirm"[^>]*disabled=""/,
  );

  const appliedHtml = renderToStaticMarkup(
    <SnapshotRestoreDialog
      target={snapOld}
      preview={preview}
      result={
        {
          ...preview,
          dry_run: false,
          safety_snapshot: snapNew,
          generation: "gen-2",
        } as unknown as SnapshotRestoreReport
      }
      busy={false}
      canWrite={true}
      onCancel={() => {}}
      onDone={() => {}}
      onConfirm={() => {}}
    />,
  );
  expect(appliedHtml).toContain("Snapshot restored");
  expect(appliedHtml).toContain(id2);
  expect(appliedHtml).toContain("Done");

  const emptyPrune = renderToStaticMarkup(
    <SnapshotPruneDialog
      open={true}
      preview={
        {
          dry_run: true,
          removed: [],
          retained: 2,
        } as unknown as SnapshotPruneReport
      }
      result={undefined}
      busy={false}
      canWrite={true}
      onClose={() => {}}
      onApply={() => {}}
    />,
  );
  expect(emptyPrune).toContain("No Snapshots to prune (2 retained).");
  expect(emptyPrune).toMatch(
    /data-testid="snapshot-prune-confirm"[^>]*disabled=""/,
  );

  const populatedPrune = renderToStaticMarkup(
    <SnapshotPruneDialog
      open={true}
      preview={
        {
          dry_run: true,
          removed: [snapOld],
          retained: 1,
        } as unknown as SnapshotPruneReport
      }
      result={undefined}
      busy={false}
      canWrite={true}
      onClose={() => {}}
      onApply={() => {}}
    />,
  );
  expect(populatedPrune).toContain(
    "Preview: would remove 1 Snapshot and retain 1.",
  );
  expect(populatedPrune).toContain("daily");
  expect(populatedPrune).not.toMatch(
    /data-testid="snapshot-prune-confirm"[^>]*disabled=""/,
  );
});

it("keeps Shell SSR clean with SnapshotSettings passed via settings slot", () => {
  globalThis.document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Document;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
  } as unknown as typeof globalThis & Window;
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;

  const html = renderToStaticMarkup(
    <Shell
      setCompact={async () => {}}
      settings={
        renderSettings(true, { status: "ready", snapshots: [snapOld] }) as never
      }
    />,
  );
  expect(html).toContain('class="todo-shell');
});

function findByTestId(
  node: unknown,
  testId: string,
): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const item of node) {
      const match = findByTestId(item, testId);
      if (match) return match;
    }
    return undefined;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  if (node.props["data-testid"] === testId) return node;
  return findByTestId(node.props.children, testId);
}

it("emits cancelRestore when dismissing before completion, but not when clicking Done after restore succeeds", () => {
  const events: string[] = [];
  let aborted = 0;
  let resetCalls = 0;

  dismissRestoreDialog({
    busy: true,
    hasTarget: true,
    hasResult: false,
    event: undefined,
    startCancel: () => {
      events.push("startCancel");
      return undefined;
    },
    abortInFlight: () => {
      aborted += 1;
    },
    resetDialog: () => {
      resetCalls += 1;
    },
  });
  expect(events).toEqual([]);
  expect(aborted).toBe(0);
  expect(resetCalls).toBe(0);

  dismissRestoreDialog({
    busy: false,
    hasTarget: true,
    hasResult: false,
    event: undefined,
    startCancel: () => {
      events.push("startCancel");
      return {
        resultCommitted: (info: unknown) => {
          events.push(`commit:${JSON.stringify(info)}`);
        },
        end: (outcome: string) => {
          events.push(`end:${outcome}`);
        },
      } as never;
    },
    abortInFlight: () => {
      aborted += 1;
    },
    resetDialog: () => {
      resetCalls += 1;
    },
  });
  expect(events).toEqual([
    "startCancel",
    'commit:{"render_stage":"layout_complete","correct":true,"outcome":"completed"}',
    "end:completed",
  ]);
  expect(aborted).toBe(1);
  expect(resetCalls).toBe(1);

  events.length = 0;
  aborted = 0;
  resetCalls = 0;
  dismissRestoreDialog({
    busy: false,
    hasTarget: true,
    hasResult: true,
    event: undefined,
    startCancel: () => {
      events.push("startCancel");
      return undefined;
    },
    abortInFlight: () => {
      aborted += 1;
    },
    resetDialog: () => {
      resetCalls += 1;
    },
  });
  expect(events).toEqual([]);
  expect(aborted).toBe(0);
  expect(resetCalls).toBe(1);

  const preview = {
    id: id1,
    dry_run: true,
    seq_before: 30,
    seq_after: 18,
    seq_delta: -12,
    task_counts: [{ profile: "work", name: "Work", before: 6, after: 4 }],
    safety_snapshot: null,
    generation: "gen-1",
  } as unknown as SnapshotRestoreReport;
  const completedResult = {
    ...preview,
    dry_run: false,
    safety_snapshot: snapNew,
    generation: "gen-2",
  } as unknown as SnapshotRestoreReport;

  let cancelCalls = 0;
  let doneCalls = 0;
  const cancellingTree = SnapshotRestoreDialog({
    target: snapOld,
    preview,
    result: undefined,
    busy: false,
    canWrite: true,
    onCancel: () => {
      cancelCalls += 1;
    },
    onDone: () => {
      doneCalls += 1;
    },
    onConfirm: () => {},
  }) as ReactElement<{
    onOpenChange: (
      next: boolean,
      details: { event: Event | undefined },
    ) => void;
  }>;
  cancellingTree.props.onOpenChange(false, { event: undefined });
  expect(cancelCalls).toBe(1);
  expect(doneCalls).toBe(0);

  cancelCalls = 0;
  doneCalls = 0;
  const completedTree = SnapshotRestoreDialog({
    target: snapOld,
    preview,
    result: completedResult,
    busy: false,
    canWrite: true,
    onCancel: () => {
      cancelCalls += 1;
    },
    onDone: () => {
      doneCalls += 1;
    },
    onConfirm: () => {},
  }) as ReactElement<{
    onOpenChange: (
      next: boolean,
      details: { event: Event | undefined },
    ) => void;
  }>;
  completedTree.props.onOpenChange(false, { event: undefined });
  const doneBtn = findByTestId(completedTree, "snapshot-restore-done");
  expect(doneBtn).toBeDefined();
  (doneBtn?.props.onClick as (() => void) | undefined)?.();
  expect(cancelCalls).toBe(0);
  expect(doneCalls).toBe(2);
});
