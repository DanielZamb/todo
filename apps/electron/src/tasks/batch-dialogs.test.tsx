import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type Bootstrap, Task } from "@todo/contract";
import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import { BatchFieldControls } from "./batch-edit-fields.tsx";
import { defaultBatchDraft } from "./batch-edit-state.ts";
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
    projects: [],
    tags: [],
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
const { BatchEditDialog, BatchEditDialogBody } = await import(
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

it("renders Edit Tasks and Import actions in TaskWorkspace with closed modal wrappers", () => {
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
    expect(html).not.toContain('data-testid="batch-edit-dialog"');
  } finally {
    globalThis.document = previousDocument;
    globalThis.window = previousWindow;
    globalThis.matchMedia = previousMatchMedia;
  }
});

it("renders BatchEditDialog and BatchEditDialogBody with drawn tasks, offline notice, and uncertain write alert", () => {
  const openHtml = renderToStaticMarkup(
    <BatchEditDialog
      open={true}
      snapshot={snapshot}
      orderedTaskIds={[t1.id]}
      session={stubSession}
      canWrite={false}
      pending={false}
      onClose={() => {}}
      returnFocus={() => null}
    />,
  );
  expect(openHtml).toContain("Edit Tasks");
  expect(openHtml).toContain("Clean inbox");
  expect(openHtml).toContain("Offline (read only)");
  expect(openHtml).toContain("Select at least one Task to edit.");

  const unknownHtml = renderToStaticMarkup(
    <Dialog open={true}>
      <DialogContent>
        <BatchEditDialogBody
          snapshot={snapshot}
          canWrite={true}
          pending={false}
          write={noopWrite("unknown")}
          onClose={() => {}}
        />
      </DialogContent>
    </Dialog>,
  );
  expect(unknownHtml).toContain("Check History before trying again.");
});

it("renders ImportTasksDialog, ImportTasksDialogBody, and BatchFieldControls cleanly", () => {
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
  expect(openHtml).toContain("Load sample");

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

  const titleFieldHtml = renderToStaticMarkup(
    <BatchFieldControls
      draft={{ ...defaultBatchDraft, field: "title", title: "Draft" }}
      disabled={false}
      onChange={() => {}}
    />,
  );
  expect(titleFieldHtml).toContain("New Title");

  const energyFieldHtml = renderToStaticMarkup(
    <BatchFieldControls
      draft={{ ...defaultBatchDraft, field: "energy", energy: "4" }}
      disabled={false}
      onChange={() => {}}
    />,
  );
  expect(energyFieldHtml).toContain("Energy 4");
});
