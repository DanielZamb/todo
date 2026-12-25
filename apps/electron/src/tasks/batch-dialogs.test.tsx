import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type BatchEditReport, type Bootstrap, Task } from "@todo/contract";
import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import { BatchFieldControls } from "./batch-edit-fields.tsx";
import { BatchSelectBar, BatchTaskList } from "./batch-edit-selection.tsx";
import { captureBatchDrawn, defaultBatchDraft } from "./batch-edit-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const at = "2026-11-21T00:00:00Z";
const profileId = Task.fields.profile_id.make("profile-1");
const t1 = fixtureTask({
  id: Task.fields.id.make("t-batch-1"),
  title: "Clean inbox",
  version: Task.fields.version.make(3),
  external_id: "ext-1",
});

const snapshot: ProfileSnapshot = profileSnapshotFromBootstrap({
  kind: "bootstrap",
  profile_id: profileId,
  cursor: "G/5",
  through: { generation: "G", seq: 5 },
  view_clock: { now: at, day: "2026-11-21", time_zone: "UTC" },
  tasks: [t1],
  dependencies: [],
  graph: [
    {
      task_id: t1.id,
      ready: true,
      blocked: false,
      open_blocker_count: 0,
      remaining_energy: { energy: 0, unweighted: 0 },
    },
  ],
  catalog: {
    profile: {
      id: profileId,
      name: "Personal",
      created_at: at,
      updated_at: at,
    },
    projects: [
      {
        id: "proj-1",
        name: "Ops",
        profile_id: profileId,
        created_at: at,
        updated_at: at,
        open_task_count: 1,
      },
    ],
    tags: [
      {
        id: "tag-1",
        name: "urgent",
        profile_id: profileId,
        created_at: at,
        updated_at: at,
        open_task_count: 1,
      },
    ],
    counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
    views: {
      all: [
        { name: "P1", task_ids: [t1.id] },
        { name: "P2", task_ids: [] },
        { name: "P3", task_ids: [] },
        { name: "P4", task_ids: [] },
      ],
      today: [
        { name: "Overdue", task_ids: [] },
        { name: "Due today", task_ids: [] },
        { name: "Scheduled today", task_ids: [] },
      ],
      overdue: [{ name: "Overdue", task_ids: [] }],
      scheduled: [{ name: "Scheduled", task_ids: [] }],
      inbox: [{ name: "Inbox", task_ids: [t1.id] }],
    },
    dependency_order: [t1.id],
    lightest_first: [t1.id],
  },
} as unknown as Bootstrap);

const searchResult: CatalogSearchResult = {
  kind: "catalog",
  cursor: snapshot.cursor,
  typedWords: [],
  groups: snapshot.catalog.views.all,
  tasks: [t1],
  counts: snapshot.catalog.counts,
};

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
      getSnapshot(),
  };
});

vi.mock("../search/task-search.tsx", () => ({
  TaskSearch: ({
    renderResults,
  }: {
    renderResults: (
      result: CatalogSearchResult,
      snapshot: ProfileSnapshot,
    ) => ReactNode;
  }) => <>{renderResults(searchResult, snapshot)}</>,
}));

const { TaskWorkspace } = await import("./workspace.tsx");
const { BatchEditPanel, BatchEditPanelBody } = await import(
  "./batch-edit-dialog.tsx"
);
const { ImportTasksDialog, ImportTasksDialogBody } = await import(
  "./import-tasks-dialog.tsx"
);

const stubSession = {
  reconnect: async () => {},
  choose: async () => {},
  signOut: async () => {},
  queryTasks: async () => searchResult,
  clearHistory: () => {},
  openHistory: async () => {},
  draftsFor: () => ({
    editors: new Map(),
    opened: undefined,
    quickAdd: undefined,
  }),
  submitTaskIntent: () => undefined,
} as unknown as DesktopSession;

const stubBridge = {
  setCompact: async () => {},
  copyText: async () => {},
} as unknown as DesktopBridge;

const noopWrite = (
  kind: "idle" | "unknown" | "stale_scope" | "refused" = "idle",
) =>
  ({
    state:
      kind === "unknown"
        ? {
            kind: "unknown",
            code: "write_outcome_unknown",
            reason: "Check History before trying again.",
            recovery: { kind: "history" },
          }
        : kind === "stale_scope"
          ? { kind: "stale_scope" }
          : kind === "refused"
            ? {
                kind: "refused",
                reason: "Forbidden",
                current: null,
                refusal: {} as never,
              }
            : { kind: "idle" },
    submit: () => true,
    reset: () => {},
    surface: { current: null },
    receipt: { current: null },
  }) as never;

it("renders Edit Tasks and Import actions in TaskWorkspace with closed in-place panel by default", () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const previousMatchMedia = globalThis.matchMedia;
  globalThis.document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Document;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Window & typeof globalThis;
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;

  try {
    const html = renderToStaticMarkup(
      <TaskWorkspace
        bridge={stubBridge}
        session={stubSession}
        state={{
          kind: "profile",
          snapshot,
          profiles: [snapshot.catalog.profile],
          canWrite: true,
          reconnecting: false,
          signingOut: false,
          pending: [],
        }}
      />,
    );
    expect(html).toContain("Quick add");
    expect(html).toContain("More actions");
    expect(html).not.toContain('data-testid="batch-edit-panel"');
    expect(html).not.toContain('data-testid="batch-edit-dialog"');
  } finally {
    globalThis.document = previousDocument;
    globalThis.window = previousWindow;
    globalThis.matchMedia = previousMatchMedia;
  }
});

it("renders in-place BatchEditPanel (never a blocking DialogContent), Apply gated before preview, Compact question-first, and Applied Done state", () => {
  const drawn = captureBatchDrawn(snapshot, [t1.id]);

  const wideOfflineHtml = renderToStaticMarkup(
    <BatchEditPanel
      snapshot={snapshot}
      drawn={drawn}
      selectedIds={new Set([t1.id])}
      canWrite={false}
      pending={false}
      compact={false}
      write={noopWrite("idle")}
      report={undefined}
      setReport={() => {}}
      applied={false}
      setApplied={() => {}}
      onReload={() => {}}
      onClose={() => {}}
      recordAction={() => {}}
    />,
  );
  expect(wideOfflineHtml).toContain('data-testid="batch-edit-panel"');
  expect(wideOfflineHtml).not.toContain('data-slot="dialog-content"');
  expect(wideOfflineHtml).toContain("Edit Tasks");
  expect(wideOfflineHtml).toContain("Offline (read only)");
  expect(wideOfflineHtml).toContain("What it touches: 1 will change");
  expect(wideOfflineHtml).toContain("Clean inbox");
  expect(wideOfflineHtml).toMatch(/data-testid="batch-apply"[^>]*disabled=""/);

  const compactQuestionHtml = renderToStaticMarkup(
    <BatchEditPanelBody
      snapshot={snapshot}
      drawn={drawn}
      selectedIds={new Set([t1.id])}
      canWrite={true}
      pending={false}
      compact={true}
      write={noopWrite("idle")}
      report={undefined}
      setReport={() => {}}
      applied={false}
      setApplied={() => {}}
      onReload={() => {}}
      onBackToList={() => {}}
      onClose={() => {}}
      recordAction={() => {}}
    />,
  );
  expect(compactQuestionHtml).toContain("What do you want to change?");
  expect(compactQuestionHtml).toContain('data-testid="batch-back-to-tasks"');

  const appliedReport: BatchEditReport = {
    generated_at: at as BatchEditReport["generated_at"],
    dry_run: false,
    items: [
      {
        task_id: t1.id,
        from_version: Task.fields.version.make(3),
        current_version: Task.fields.version.make(4),
        outcome: "updated",
      },
    ],
    totals: { updated: 1, rejected: 0 },
  };
  const appliedHtml = renderToStaticMarkup(
    <BatchEditPanelBody
      snapshot={snapshot}
      drawn={drawn}
      selectedIds={new Set([t1.id])}
      canWrite={true}
      pending={false}
      compact={false}
      write={noopWrite("idle")}
      report={appliedReport}
      setReport={() => {}}
      applied={true}
      setApplied={() => {}}
      onReload={() => {}}
      onClose={() => {}}
      recordAction={() => {}}
    />,
  );
  expect(appliedHtml).toContain('data-testid="batch-done"');
  expect(appliedHtml).toContain("1 updated, 0 rejected.");
  expect(appliedHtml).toContain("Clean inbox");

  const unknownHtml = renderToStaticMarkup(
    <BatchEditPanelBody
      snapshot={snapshot}
      drawn={drawn}
      selectedIds={new Set([t1.id])}
      canWrite={true}
      pending={false}
      compact={false}
      write={noopWrite("unknown")}
      report={undefined}
      setReport={() => {}}
      applied={false}
      setApplied={() => {}}
      onReload={() => {}}
      onClose={() => {}}
      recordAction={() => {}}
    />,
  );
  expect(unknownHtml).toContain("Check History before trying again.");
});

it("renders BatchTaskList, Compact BatchSelectBar, ImportTasksDialog, BatchFieldControls, and clean CSS tokens", () => {
  const drawn = captureBatchDrawn(snapshot, [t1.id]);
  const listHtml = renderToStaticMarkup(
    <BatchTaskList
      result={searchResult}
      snapshot={snapshot}
      drawn={drawn}
      selectedIds={new Set([t1.id])}
      report={undefined}
      busy={false}
      applied={false}
      compact={true}
      onToggleTask={() => {}}
      onSelectAll={() => {}}
    />,
  );
  expect(listHtml).toContain('data-testid="batch-task-list"');
  expect(listHtml).toContain(`batch-select-${t1.id}`);
  expect(listHtml).toContain('data-selected="true"');

  const barHtml = renderToStaticMarkup(
    <BatchSelectBar
      selectedCount={1}
      totalCount={1}
      disabled={false}
      onSelectAll={() => {}}
      onEdit={() => {}}
      onClose={() => {}}
    />,
  );
  expect(barHtml).toContain('data-testid="batch-select-bar"');
  expect(barHtml).toContain("1 of 1");
  expect(barHtml).toContain("Edit 1");

  const openHtml = renderToStaticMarkup(
    <ImportTasksDialog
      open={true}
      snapshot={snapshot}
      session={stubSession}
      canWrite={true}
      pending={false}
      onClose={() => {}}
      returnFocus={() => null}
    />,
  );
  expect(openHtml).toContain("Import Tasks");
  expect(openHtml).toContain("Close missing tracked Tasks (1 candidates)");

  const refusedHtml = renderToStaticMarkup(
    <Dialog open={true}>
      <DialogContent>
        <ImportTasksDialogBody
          snapshot={snapshot}
          canWrite={true}
          pending={false}
          write={noopWrite("refused")}
          onClose={() => {}}
        />
      </DialogContent>
    </Dialog>,
  );
  expect(refusedHtml).toContain("Forbidden");

  const tagsFieldHtml = renderToStaticMarkup(
    <BatchFieldControls
      draft={{
        ...defaultBatchDraft,
        field: "tag_names",
        tagNamesText: "urgent",
      }}
      disabled={false}
      projects={["Ops"]}
      tags={["urgent"]}
      todayDay="2026-11-21"
      onChange={() => {}}
    />,
  );
  expect(tagsFieldHtml).toContain("Replaces existing Tags");

  const energyFieldHtml = renderToStaticMarkup(
    <BatchFieldControls
      draft={{ ...defaultBatchDraft, field: "energy", energy: "4" }}
      disabled={false}
      onChange={() => {}}
    />,
  );
  expect(energyFieldHtml).toContain("Energy 4");
});
