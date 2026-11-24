import { expect, it } from "@effect/vitest";
import { ClientFailure } from "@todo/client-core";
import {
  type ActedOpLogEntry,
  CONTRACT_MAJOR,
  CONTRACT_MAJOR_HEADER,
} from "@todo/contract";
import { interactionBudgets } from "@todo/profiler";
import { renderToStaticMarkup } from "react-dom/server";
import {
  actedHistory,
  instant,
} from "../../../../packages/contract/test/fixture/data.ts";
import type { DesktopBridge, HttpRequest } from "../../desktop/bridge.ts";
import {
  canRetryLoad,
  choosingErrorView,
  isServerMismatch,
  mismatchFlag,
  recordDisabledWriteIntent,
  recoveryInteraction,
  unavailableView,
} from "../session/recovery-interactions.ts";
import { createDesktopSession } from "../session/session.ts";
import type { ShellProfiler } from "../shell/interaction.ts";
import { layoutInteraction } from "../shell/layout-interactions.ts";
import { conflictInteraction } from "./conflict-interactions.ts";
import { valuesOf } from "./conflict-merge.ts";
import { ConflictView } from "./conflict-view.tsx";
import { conflictRows, resultRows } from "./conflict-view-model.ts";
import {
  isInitialDependencyEdge,
  matchDependencyPrefix,
  normalizeDependencyPrefix,
} from "./dependency-choices.ts";
import { type Access, idle, retryRead } from "./history-access.ts";
import { historyInteraction } from "./history-interactions.ts";
import { HistoryPanel } from "./history-panel.tsx";
import { HistoryRecord } from "./history-record.tsx";
import { HistoryView } from "./history-view.tsx";
import { TaskConflict } from "./task-conflict.tsx";
import { activateSave, EditorFooter } from "./task-editor-footer.tsx";
import {
  dependencyInteraction,
  primaryTransitionFor,
  transitionInteraction,
} from "./task-editor-interactions.ts";
import { fixtureTask } from "./task-fixture.ts";

type Started = {
  readonly category: {
    readonly inventory_id: string;
    readonly subtype: string;
  };
  readonly context: Record<string, unknown>;
  readonly committed: Array<Record<string, unknown>>;
  readonly ended: string[];
};

function createTestProfiler(): {
  readonly profiler: ShellProfiler;
  readonly started: Started[];
} {
  const started: Started[] = [];
  const profiler = {
    startInteraction(
      category: { readonly inventory_id: string; readonly subtype: string },
      context: Record<string, unknown> = {},
    ) {
      const entry: Started = { category, context, committed: [], ended: [] };
      started.push(entry);
      return {
        request(signal?: AbortSignal) {
          return {
            ...(signal === undefined ? {} : { signal }),
            trace: {
              trace_id: "trace-1" as never,
              action_id: "action-1" as never,
              request_id: "req-1" as never,
            },
          };
        },
        startSpan: () => () => {},
        modelPublished: () => {},
        resultCommitted(result: Record<string, unknown>) {
          entry.committed.push(result);
        },
        end(reason: string) {
          entry.ended.push(reason);
        },
      };
    },
    observeSpan: () => {},
    observeRequest: () => {},
  } as unknown as ShellProfiler;
  return { profiler, started };
}

it("registers valid profiler budget rows for all 21 Wave 1 interaction subtypes", () => {
  const wave1 = [
    ...Object.values(layoutInteraction),
    transitionInteraction,
    ...Object.values(historyInteraction),
    ...Object.values(conflictInteraction),
    dependencyInteraction.openSection,
    dependencyInteraction.search,
    dependencyInteraction.prefix,
    dependencyInteraction.initialEdge,
    ...Object.values(recoveryInteraction),
  ];
  expect(wave1).toHaveLength(21);
  for (const { inventory_id, subtype } of wave1) {
    const row = interactionBudgets.find(
      (candidate) =>
        candidate.inventory_id === inventory_id &&
        candidate.subtype === subtype,
    );
    expect(
      row,
      `Missing budget row for ${inventory_id} ${subtype}`,
    ).toBeDefined();
    expect(row?.median_ms).toBeGreaterThan(0);
    expect(row?.p99_ms).toBeGreaterThan(0);
  }
});

it("maps I12 taskTransition and selects primary complete/reopen transitions by task status", () => {
  expect(transitionInteraction).toEqual({
    inventory_id: "I12",
    subtype: "taskTransition",
  });
  expect(primaryTransitionFor("open")).toBe("complete");
  expect(primaryTransitionFor("done")).toBe("reopen");
  expect(primaryTransitionFor("cancelled")).toBe("reopen");
});

it("handles I15 retryHistory guards in retryRead, renders Retry History on failed state, and toggles HistoryRecord details safely", () => {
  expect(historyInteraction).toEqual({
    retry: { inventory_id: "I15", subtype: "retryHistory" },
    expand: { inventory_id: "I15", subtype: "expandHistory" },
  });

  const target = "task-a" as never;
  const viewOpen: Access = { ...idle, opened: target };
  const tabWatch: Access = { ...idle, watching: target };

  // Retries view or tab when failed.
  expect(
    retryRead(viewOpen, {
      target,
      allowed: true,
      held: { task: target },
      failed: true,
    }),
  ).toEqual({
    access: { ...idle, opened: target, viewReading: true },
    effects: [{ type: "read", task: target, for: "view" }],
  });
  expect(
    retryRead(tabWatch, {
      target,
      allowed: true,
      held: { task: target },
      failed: true,
    }),
  ).toEqual({
    access: { ...idle, watching: target, tabReading: true },
    effects: [{ type: "read", task: target, for: "tab" }],
  });

  // Stays idle when held entries did not fail, already reading, offline, or missing target.
  expect(
    retryRead(viewOpen, {
      target,
      allowed: true,
      held: { task: target },
      failed: false,
    }),
  ).toEqual({ access: viewOpen, effects: [] });
  expect(
    retryRead(
      { ...idle, opened: target, viewReading: true },
      {
        target,
        allowed: true,
        failed: true,
      },
    ),
  ).toEqual({
    access: { ...idle, opened: target, viewReading: true },
    effects: [],
  });
  expect(retryRead(viewOpen, { target, allowed: false, failed: true })).toEqual(
    {
      access: viewOpen,
      effects: [],
    },
  );
  expect(
    retryRead(viewOpen, { target: undefined, allowed: true, failed: true }),
  ).toEqual({
    access: viewOpen,
    effects: [],
  });

  const task = fixtureTask();
  const viewFailed = renderToStaticMarkup(
    <HistoryView
      history={{ task: task.id, kind: "failed" }}
      task={task}
      context={{ task: task.id, title: (id) => id }}
      compact={false}
      intoEditor
      back={() => {}}
      onRetry={() => {}}
      result={{ current: null }}
      copyText={async () => {}}
    />,
  );
  expect(viewFailed).toContain("Retry History");
  const panelFailed = renderToStaticMarkup(
    <HistoryPanel
      history={{ task: task.id, kind: "failed" }}
      allowed
      context={{ task: task.id, title: (id) => id }}
      result={{ current: null }}
      onRetry={() => {}}
    />,
  );
  expect(panelFailed).toContain("Retry History");

  const entry = actedHistory[0];
  if (!entry) throw new Error("Expected fixture history entry");
  const redactedActorEntry = {
    ...entry,
    actor: "ses_supersecret12345",
  } as unknown as ActedOpLogEntry;
  const recordHtml = renderToStaticMarkup(
    <HistoryRecord entry={redactedActorEntry} now={Date.parse(instant)} />,
  );
  expect(recordHtml).toContain("history-record-toggle");
  expect(recordHtml).toContain('aria-expanded="false"');
  expect(recordHtml).toContain("Details");
  expect(recordHtml).not.toContain("ses_supersecret12345");
});

it("defines all 4 I16 conflict interaction subtypes and renders ConflictView & TaskConflict controls", () => {
  expect(conflictInteraction).toEqual({
    openLatest: { inventory_id: "I16", subtype: "openLatest" },
    resolveField: { inventory_id: "I16", subtype: "resolveField" },
    saveResolution: { inventory_id: "I16", subtype: "saveResolution" },
    cancelConflict: { inventory_id: "I16", subtype: "cancelConflict" },
  });

  const baseTask = fixtureTask({ version: 3 as never });
  const latestTask = fixtureTask({
    version: 5 as never,
    title: "Updated remotely",
  });
  const mineTask = { ...baseTask, title: "Updated locally" };
  const context = {
    projects: [],
    tags: [],
    time: () => "now",
    rule: (value: { rrule: string }) => value.rrule,
  };
  const sides = {
    draft: valuesOf(mineTask),
    base: valuesOf(baseTask),
    latest: valuesOf(latestTask),
    context,
  };

  const reviewHtml = renderToStaticMarkup(
    <TaskConflict
      latest={latestTask}
      reviewRef={{ current: null }}
      onReview={() => {}}
    />,
  );
  expect(reviewHtml).toContain("Review conflict");

  const conflictHtml = renderToStaticMarkup(
    <ConflictView
      mode="edit"
      host="pane"
      compact={false}
      baseVersion={3}
      latestVersion={5}
      rows={conflictRows(sides)}
      result={resultRows(sides, {})}
      choices={{}}
      onChoose={() => {}}
      pending={false}
      readOnly={false}
      headingRef={null}
      onBack={() => {}}
      onSave={() => {}}
    />,
  );
  expect(conflictHtml).toContain("Keep all mine");
  expect(conflictHtml).toContain("Keep all theirs");
});

it("handles I21 initial edge detection and prefix validation/matching deterministically", () => {
  expect(dependencyInteraction).toMatchObject({
    open: { inventory_id: "I21", subtype: "openDependencyPicker" },
    openSection: { inventory_id: "I21", subtype: "openDependencies" },
    search: { inventory_id: "I21", subtype: "dependencySearch" },
    prefix: { inventory_id: "I21", subtype: "dependencyPrefix" },
    initialEdge: { inventory_id: "I21", subtype: "initialEdge" },
    close: { inventory_id: "I21", subtype: "closeDependencyPicker" },
    toggle: { inventory_id: "I21", subtype: "toggleDependency" },
  });

  const root = fixtureTask({
    id: "0f9b6c1e-0000-0000-0000-000000000001" as never,
  });
  const peerB = fixtureTask({
    id: "0f9b6c1e-0000-0000-0000-000000000002" as never,
    title: "Beta",
  });
  const peerC = fixtureTask({
    id: "0f9b6c1e-0000-0000-0000-000000000003" as never,
    title: "Gamma",
  });
  const other = fixtureTask({
    id: "abcdef12-0000-0000-0000-000000000004" as never,
    title: "Other",
  });

  const makeDeps = (edges: ReadonlyArray<readonly [string, string]>) =>
    new Map(
      edges.map(([dependent_id, blocker_id], index) => [
        `e${index}` as never,
        {
          dependent_id: dependent_id as never,
          blocker_id: blocker_id as never,
        } as never,
      ]),
    );

  expect(isInitialDependencyEdge({ dependencies: makeDeps([]) }, root.id)).toBe(
    true,
  );
  expect(
    isInitialDependencyEdge(
      { dependencies: makeDeps([[peerB.id, peerC.id]]) },
      root.id,
    ),
  ).toBe(true);
  expect(
    isInitialDependencyEdge(
      { dependencies: makeDeps([[root.id, peerB.id]]) },
      root.id,
    ),
  ).toBe(false);
  expect(
    isInitialDependencyEdge(
      { dependencies: makeDeps([[peerB.id, root.id]]) },
      root.id,
    ),
  ).toBe(false);

  expect(normalizeDependencyPrefix("id:ab")).toBe("ab");
  expect(normalizeDependencyPrefix("  ID:0F9B-  ")).toBe("0f9b-");
  expect(normalizeDependencyPrefix("#deadbeef")).toBe("deadbeef");
  expect(normalizeDependencyPrefix("0f9b6c1e-")).toBe("0f9b6c1e-");
  expect(normalizeDependencyPrefix("id:a")).toBeUndefined();
  expect(normalizeDependencyPrefix("id:bad query")).toBeUndefined();
  expect(normalizeDependencyPrefix("abc")).toBeUndefined();
  expect(normalizeDependencyPrefix("launch notes")).toBeUndefined();

  const tasks = new Map([
    [peerC.id, peerC],
    [root.id, root],
    [other.id, other],
    [peerB.id, peerB],
  ]);
  expect(matchDependencyPrefix({ tasks }, root.id, "0f9b6c1e")).toEqual([
    peerB,
    peerC,
  ]);
  expect(matchDependencyPrefix({ tasks }, root.id, "abcdef")).toEqual([other]);
});

it("detects I30 serverMismatch, gates retryLoad in session, and records disabledWriteIntent", async () => {
  expect(recoveryInteraction).toEqual({
    retryLoad: { inventory_id: "I30", subtype: "retryLoad" },
    serverMismatch: { inventory_id: "I30", subtype: "serverMismatch" },
    offlineView: { inventory_id: "I30", subtype: "offlineView" },
    disabledWriteIntent: {
      inventory_id: "I30",
      subtype: "disabledWriteIntent",
    },
  });

  const mismatchError = new ClientFailure(
    { code: "incompatible_contract", exitCode: 1 },
    "Mismatch",
  );
  const networkError = new ClientFailure(
    { code: "server_required", exitCode: 1 },
    "Offline",
  );
  expect(isServerMismatch(mismatchError)).toBe(true);
  expect(isServerMismatch(networkError)).toBe(false);
  expect(isServerMismatch(new Error("boom"))).toBe(false);
  expect(mismatchFlag(mismatchError)).toEqual({ mismatch: true });
  expect(mismatchFlag(networkError)).toEqual({});
  expect(unavailableView(mismatchError, true)).toEqual({
    kind: "unavailable",
    error: "The Todo server uses an incompatible contract.",
    canSignOut: true,
    mismatch: true,
  });
  expect(
    choosingErrorView([{ id: "p1" as never, name: "Work" }], mismatchError),
  ).toEqual({
    kind: "choosing",
    profiles: [{ id: "p1", name: "Work" }],
    error: "The Todo server uses an incompatible contract.",
    mismatch: true,
  });
  expect(
    canRetryLoad({
      kind: "choosing",
      profiles: [],
      error: "Failed",
      loading: false,
      signingOut: false,
    }),
  ).toBe(true);
  expect(canRetryLoad({ kind: "choosing", profiles: [] })).toBe(false);
  expect(
    canRetryLoad({
      kind: "choosing",
      profiles: [],
      error: "Failed",
      loading: true,
    }),
  ).toBe(false);
  expect(
    canRetryLoad({
      kind: "choosing",
      profiles: [],
      error: "Failed",
      signingOut: true,
    }),
  ).toBe(false);

  // Disabled write intent and footer unavailable state.
  const calls: string[] = [];
  const native = {} as Event;
  activateSave(
    false,
    { preventDefault: () => calls.push("prevent"), nativeEvent: native },
    () => calls.push("save"),
    (event) => calls.push(event === native ? "disabled" : "other"),
  );
  expect(calls).toEqual(["prevent", "disabled"]);

  const footerHtml = renderToStaticMarkup(
    <EditorFooter
      state={{ kind: "saved", text: "Saved" }}
      form="f"
      canSave={false}
      unavailable
      label="Save changes"
      onSave={() => {}}
      onDisabledIntent={() => {}}
    />,
  );
  expect(footerHtml).toContain('aria-disabled="true"');
  expect(footerHtml).toContain('data-disabled=""');

  const intentProfiler = createTestProfiler();
  let measured = 0;
  recordDisabledWriteIntent(intentProfiler.profiler, undefined, {
    getBoundingClientRect() {
      measured += 1;
      return {} as DOMRect;
    },
  } as unknown as HTMLElement);
  expect(measured).toBe(1);
  expect(intentProfiler.started[0]?.category).toEqual(
    recoveryInteraction.disabledWriteIntent,
  );
  expect(intentProfiler.started[0]?.committed).toEqual([
    { render_stage: "layout_complete", correct: true, outcome: "completed" },
  ]);
  expect(intentProfiler.started[0]?.ended).toEqual(["completed"]);

  // Live session check: incompatible endpoint publishes unavailable + mismatch: true.
  const mismatchProfiler = createTestProfiler();
  const mismatchBridge: DesktopBridge = {
    endpoint: async () => {
      throw mismatchError;
    },
    credential: {
      read: async () => "ses_token",
      store: async () => {},
      clear: async () => {},
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open: async () => ({ kind: "failed" }),
      read: async () => null,
      cancel: async () => {},
    },
  };
  const sessionA = createDesktopSession(
    mismatchBridge,
    mismatchProfiler.profiler,
  );
  await sessionA.restore();
  expect(sessionA.getView()).toMatchObject({
    kind: "unavailable",
    mismatch: true,
    canSignOut: true,
  });

  // Live session check: choosing error + retryLoad triggers I30 retryLoad.
  const retryProfiler = createTestProfiler();
  const bodies = new Map<string, Uint8Array<ArrayBuffer> | null>();
  const at = "2026-11-21T00:00:00Z";
  const retryBridge: DesktopBridge = {
    endpoint: async () => ({ origin: "http://127.0.0.1:1", pin: "pin-1" }),
    credential: {
      read: async () => "ses_token",
      store: async () => {},
      clear: async () => {},
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open: async (req: HttpRequest) => {
        if (req.path === "/profiles") {
          const payload = new TextEncoder().encode(
            JSON.stringify([
              {
                id: "p1",
                name: "Work",
                created_at: at,
                updated_at: at,
                open_task_count: 0,
                inbox_task_count: 0,
              },
            ]),
          ) as Uint8Array<ArrayBuffer>;
          bodies.set(req.id, payload);
          return {
            kind: "response",
            status: 200,
            statusText: "OK",
            headers: [
              ["content-type", "application/json"],
              [CONTRACT_MAJOR_HEADER, String(CONTRACT_MAJOR)],
            ],
            streaming: true,
          };
        }
        return {
          kind: "response",
          status: 200,
          statusText: "OK",
          headers: [[CONTRACT_MAJOR_HEADER, String(CONTRACT_MAJOR + 1)]],
          streaming: false,
        };
      },
      read: async ({ id }) => {
        const chunk = bodies.get(id) ?? null;
        bodies.delete(id);
        return chunk;
      },
      cancel: async () => {},
    },
  };
  const sessionB = createDesktopSession(retryBridge, retryProfiler.profiler);
  const ready = new Promise<void>((resolve) => {
    const unsub = sessionB.subscribe(() => {
      const current = sessionB.getView();
      if (current.kind === "choosing" && current.error) {
        unsub();
        resolve();
      }
    });
  });
  await sessionB.restore();
  await Promise.race([
    ready,
    new Promise((resolve) => setTimeout(resolve, 500)),
  ]);
  const choosingFailed = sessionB.getView();
  expect(choosingFailed).toMatchObject({
    kind: "choosing",
    mismatch: true,
  });
  expect((choosingFailed as { error?: string }).error).toBeTruthy();

  void sessionB.retryLoad({ input: "pointer", compact: false });
  expect(
    retryProfiler.started.some(
      (entry) =>
        entry.category.inventory_id === "I30" &&
        entry.category.subtype === "retryLoad",
    ),
  ).toBe(true);
  sessionB.close();
});
