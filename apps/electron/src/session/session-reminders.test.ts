import { describe, expect, it } from "@effect/vitest";
import {
  applyProfilePatch,
  type ProfileSnapshot,
  type ProfileSync,
  profileSnapshotFromBootstrap,
  type SyncedProfileScope,
} from "@todo/client-core";
import type { Bootstrap, Patch } from "@todo/contract";
import type { DesktopConnection } from "./connection.ts";
import {
  createReminderBridge,
  detectReminderScanWindow,
  extractReminderDeliveries,
  normalizeDueKey,
  type ReminderDelivery,
  reminderDueCacheKey,
  subscribeSnapshotReminders,
  type TaskHistoryEntries,
} from "./session-reminders.ts";
import type { ProfileId, SessionTask, View } from "./session-types.ts";

function must<T>(value: T | null | undefined, label = "expected value"): T {
  if (value === null || value === undefined) throw new Error(label);
  return value;
}

function applyMust(snapshot: ProfileSnapshot, patch: Patch): ProfileSnapshot {
  return must(applyProfilePatch(snapshot, patch), "expected patch to apply");
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

const at = "2026-11-24T10:00:00.000Z" as SessionTask["created_at"];
const workProfile = "work" as ProfileId;
const homeProfile = "home" as ProfileId;
const dueTaskA = "task-due-a" as SessionTask["id"];
const dueTaskB = "task-due-b" as SessionTask["id"];
const dateOnlyTask = "task-date-only" as SessionTask["id"];
const doneTask = "task-done" as SessionTask["id"];

function makeTask(
  id: SessionTask["id"],
  overrides?: Partial<SessionTask>,
): SessionTask {
  return {
    id,
    profile_id: workProfile,
    version: 1 as SessionTask["version"],
    title: `Title for ${id}`,
    description: null,
    project_id: null,
    priority: "P2",
    scheduled_at: null,
    due_at: {
      kind: "instant",
      utc: "2026-11-24T12:00:00Z" as Extract<
        NonNullable<SessionTask["due_at"]>,
        { kind: "instant" }
      >["utc"],
      time_zone: "UTC" as Extract<
        NonNullable<SessionTask["due_at"]>,
        { kind: "instant" }
      >["time_zone"],
    },
    energy: null,
    estimate_min: null,
    source: "desktop" as SessionTask["source"],
    tags: [],
    status: "open",
    occurrence: null,
    created_at: at,
    updated_at: at,
    completed_at: null,
    deleted_at: null,
    ...overrides,
  };
}

function makeBootstrap(
  tasks: readonly SessionTask[],
  seq = 10,
  generation = "initial",
  profileId: ProfileId = workProfile,
): Bootstrap {
  return {
    kind: "bootstrap",
    profile_id: profileId,
    cursor: `cur-${generation}-${seq}` as Bootstrap["cursor"],
    view_clock: {
      now: at,
      day: "2026-11-24" as Bootstrap["view_clock"]["day"],
      time_zone: "UTC" as Bootstrap["view_clock"]["time_zone"],
    },
    through: { generation, seq },
    tasks: [...tasks],
    dependencies: [],
    graph: [],
    catalog: {
      profile: {
        id: profileId,
        name: profileId === workProfile ? "Work" : "Home",
        created_at: at,
        updated_at: at,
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
        all: [
          { name: "P1", task_ids: [] },
          { name: "P2", task_ids: tasks.map((t) => t.id) },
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
        inbox: [{ name: "Inbox", task_ids: [] }],
      },
      dependency_order: [],
      lightest_first: [],
    },
  } as unknown as Bootstrap;
}

function makeEmptyPatch(
  prev: ProfileSnapshot,
  seq: number,
  overrides?: Partial<Patch>,
): Patch {
  return {
    kind: "patch",
    profile_id: prev.profile_id,
    predecessor: prev.cursor,
    cursor: `cur-${prev.through.generation}-${seq}` as Patch["cursor"],
    view_clock: prev.view_clock,
    through: { generation: prev.through.generation, seq },
    tasks: { upserted: [], removed: [] },
    dependencies: { added: [], removed: [] },
    graph: { upserted: [], removed: [] },
    ...overrides,
  };
}

function makeSnapshot(
  tasks: readonly SessionTask[],
  seq = 10,
  generation = "initial",
  profileId: ProfileId = workProfile,
): ProfileSnapshot {
  return profileSnapshotFromBootstrap(
    makeBootstrap(tasks, seq, generation, profileId),
  );
}

function makeProfileView(
  snapshot: ProfileSnapshot,
  overrides?: Partial<Extract<View, { kind: "profile" }>>,
): Extract<View, { kind: "profile" }> {
  return {
    kind: "profile",
    snapshot,
    profiles: [
      { id: workProfile, name: "Work" },
      { id: homeProfile, name: "Home" },
    ],
    reconnecting: false,
    pending: [],
    canWrite: true,
    ...overrides,
  };
}

function makeHistoryReminderEntry(
  seq: number,
  taskId: SessionTask["id"],
  dueAt = "2026-11-24T12:00:00.000Z",
  title = "Submit taxes",
  overrides?: Record<string, unknown>,
): TaskHistoryEntries[number] {
  return {
    seq,
    actor: "scheduler-1",
    actor_kind: "scheduler",
    profile: workProfile,
    from_version: 1,
    to_version: null,
    outcome: "committed",
    reason: null,
    event: {
      kind: "ReminderFired",
      occurred_at: "2026-11-24T12:00:01.000Z",
      task_id: taskId,
      due_at: dueAt,
      task_version: 1,
      title,
    },
    ...overrides,
  } as unknown as TaskHistoryEntries[number];
}

describe("session-reminders (patches.stream + readHistory)", () => {
  it("detects reminder scan windows on no-view-change patches, multi-seq jumps, and unchanged bootstraps", {
    timeout: 5_000,
  }, () => {
    const taskA = makeTask(dueTaskA);
    const taskDate = makeTask(dateOnlyTask, {
      due_at: {
        kind: "date",
        date: "2026-11-24" as Extract<
          NonNullable<SessionTask["due_at"]>,
          { kind: "date" }
        >["date"],
      },
    });
    const taskDone = makeTask(doneTask, { status: "done" });
    const prev = makeSnapshot([taskA, taskDate, taskDone], 10, "initial");

    // 1. Empty patch (seq 10 -> 11) selects open instant-due Tasks only.
    const emptyNext = applyMust(prev, makeEmptyPatch(prev, 11));
    const window1 = detectReminderScanWindow(prev, emptyNext);
    expect(window1).toEqual({
      profileId: workProfile,
      generation: "initial",
      fromSeq: 10,
      toSeq: 11,
      candidates: [{ taskId: dueTaskA, dueKeys: ["2026-11-24T12:00:00.000Z"] }],
    });

    // 2. Single-seq task view change is skipped; multi-seq jump includes prev completed task.
    const editedTaskA = makeTask(dueTaskA, {
      status: "done",
      version: 2 as SessionTask["version"],
    });
    const singleViewChange = applyMust(
      prev,
      makeEmptyPatch(prev, 11, {
        tasks: { upserted: [editedTaskA], removed: [] },
      }),
    );
    expect(detectReminderScanWindow(prev, singleViewChange)).toBeUndefined();

    const multiSeqJump = applyMust(
      prev,
      makeEmptyPatch(prev, 13, {
        tasks: { upserted: [editedTaskA], removed: [] },
      }),
    );
    expect(detectReminderScanWindow(prev, multiSeqJump)).toEqual({
      profileId: workProfile,
      generation: "initial",
      fromSeq: 10,
      toSeq: 13,
      candidates: [{ taskId: dueTaskA, dueKeys: ["2026-11-24T12:00:00.000Z"] }],
    });

    // 3. Reconnect bootstrap (+1 seq) with unchanged task versions detects window;
    //    a (+1 seq) bootstrap whose open task version changed is NOT a reminder-only window.
    const reconnectSnap = makeSnapshot([taskA, taskDate, taskDone], 11);
    expect(detectReminderScanWindow(prev, reconnectSnap)).toEqual({
      profileId: workProfile,
      generation: "initial",
      fromSeq: 10,
      toSeq: 11,
      candidates: [{ taskId: dueTaskA, dueKeys: ["2026-11-24T12:00:00.000Z"] }],
    });
    const retitledOpenA = makeTask(dueTaskA, {
      title: "Updated title",
      version: 2 as SessionTask["version"],
    });
    const editedBootstrap = makeSnapshot(
      [retitledOpenA, taskDate, taskDone],
      11,
    );
    expect(detectReminderScanWindow(prev, editedBootstrap)).toBeUndefined();

    // 4. alreadyReminded matches canonicalized receiptKey and allows edited due_at.
    expect(normalizeDueKey("2026-11-24T12:00:00Z")).toBe(
      "2026-11-24T12:00:00.000Z",
    );
    const cached = new Set([
      reminderDueCacheKey("initial", dueTaskA, "2026-11-24T12:00:00.000Z"),
    ]);
    expect(detectReminderScanWindow(prev, emptyNext, cached)).toBeUndefined();

    const rescheduledTask = makeTask(dueTaskA, {
      due_at: {
        kind: "instant",
        utc: "2026-11-24T13:30:00Z" as Extract<
          NonNullable<SessionTask["due_at"]>,
          { kind: "instant" }
        >["utc"],
        time_zone: "UTC" as Extract<
          NonNullable<SessionTask["due_at"]>,
          { kind: "instant" }
        >["time_zone"],
      },
    });
    const editedPrev = makeSnapshot([rescheduledTask], 11);
    const editedNext = applyMust(editedPrev, makeEmptyPatch(editedPrev, 12));
    expect(detectReminderScanWindow(editedPrev, editedNext, cached)).toEqual({
      profileId: workProfile,
      generation: "initial",
      fromSeq: 11,
      toSeq: 12,
      candidates: [{ taskId: dueTaskA, dueKeys: ["2026-11-24T13:30:00.000Z"] }],
    });

    // 5. Generation change, profile mismatch, or non-increasing seq return undefined.
    const genSwitch = makeSnapshot([taskA], 12, "snap-2");
    expect(detectReminderScanWindow(prev, genSwitch)).toBeUndefined();
    const otherProfile = makeSnapshot([taskA], 12, "initial", homeProfile);
    expect(detectReminderScanWindow(prev, otherProfile)).toBeUndefined();
  });

  it("extracts only in-range committed ReminderFired entries for the active profile sorted by seq", {
    timeout: 5_000,
  }, () => {
    const deliveries = extractReminderDeliveries(
      [
        makeHistoryReminderEntry(10, dueTaskA, undefined, "Boundary"),
        makeHistoryReminderEntry(13, dueTaskB, undefined, "Later"),
        makeHistoryReminderEntry(11, dueTaskA, undefined, "First"),
        makeHistoryReminderEntry(11, dueTaskA, undefined, "Duplicate seq"),
        makeHistoryReminderEntry(12, dueTaskA, undefined, "Wrong profile", {
          profile: homeProfile,
        }),
        makeHistoryReminderEntry(12, dueTaskA, undefined, "Rejected", {
          outcome: "rejected",
          reason: "conflict",
          to_version: null,
        }),
        {
          seq: 12,
          actor: "user-1",
          actor_kind: "session",
          profile: workProfile,
          from_version: 1,
          to_version: 2,
          outcome: "committed",
          reason: null,
          event: {
            kind: "TaskCompleted",
            occurred_at: "2026-11-24T12:00:02.000Z",
            task_id: dueTaskA,
          },
        } as unknown as TaskHistoryEntries[number],
        makeHistoryReminderEntry(14, dueTaskA, undefined, "After window"),
      ],
      {
        profileId: workProfile,
        generation: "initial",
        fromSeq: 10,
        toSeq: 13,
      },
    );

    expect(deliveries).toEqual([
      {
        seq: 11,
        generation: "initial",
        profileId: workProfile,
        taskId: dueTaskA,
        dueAt: "2026-11-24T12:00:00.000Z",
        title: "First",
      },
      {
        seq: 13,
        generation: "initial",
        profileId: workProfile,
        taskId: dueTaskB,
        dueAt: "2026-11-24T12:00:00.000Z",
        title: "Later",
      },
    ]);
  });

  it("polls readHistory across candidates, isolates per-task errors, and sorts results", {
    timeout: 5_000,
  }, async () => {
    const snap = makeSnapshot([makeTask(dueTaskA), makeTask(dueTaskB)], 12);
    const scope = { profile: workProfile } as unknown as SyncedProfileScope;
    const calls: string[] = [];

    const bridge = createReminderBridge({
      getState: () => ({
        view: makeProfileView(snap),
        active: { getScope: () => scope } as unknown as ProfileSync,
        connection: {} as DesktopConnection,
        credential: "tok",
        accessVersion: 1,
      }),
      readTaskHistory: async (_scope, taskId) => {
        calls.push(taskId);
        if (taskId === dueTaskA) throw new Error("transient read failure");
        return [makeHistoryReminderEntry(11, dueTaskB, undefined, "Pay rent")];
      },
    });

    const window = must(
      detectReminderScanWindow(
        makeSnapshot([makeTask(dueTaskA), makeTask(dueTaskB)], 10),
        snap,
      ),
    );
    const result = await bridge.pollRemindersForRange(window);
    expect(calls).toEqual([dueTaskA, dueTaskB]);
    expect(result).toEqual([
      {
        seq: 11,
        generation: "initial",
        profileId: workProfile,
        taskId: dueTaskB,
        dueAt: "2026-11-24T12:00:00.000Z",
        title: "Pay rent",
      },
    ]);
  });

  it("enforces pre and post fences on accessVersion, scope, signingOut, reconnecting, profile, generation, and abort", {
    timeout: 5_000,
  }, async () => {
    const snap = makeSnapshot([makeTask(dueTaskA)], 11);
    const scope = { profile: workProfile } as unknown as SyncedProfileScope;
    let accessVersion = 3;
    let currentView: View = makeProfileView(snap);
    let activeScope: SyncedProfileScope | undefined = scope;
    const readWait = deferred<TaskHistoryEntries>();

    const bridge = createReminderBridge({
      getState: () => ({
        view: currentView,
        active: activeScope
          ? ({ getScope: () => activeScope } as unknown as ProfileSync)
          : undefined,
        connection: {} as DesktopConnection,
        credential: "tok",
        accessVersion,
      }),
      readTaskHistory: async () => readWait.promise,
    });

    const window = must(
      detectReminderScanWindow(makeSnapshot([makeTask(dueTaskA)], 10), snap),
    );

    // In-flight accessVersion change discards results cleanly.
    const pending = bridge.pollRemindersForRange(window);
    accessVersion = 4;
    readWait.resolve([makeHistoryReminderEntry(11, dueTaskA)]);
    expect(await pending).toEqual([]);

    // Reconnecting or signingOut pre-fence refuses without calling readTaskHistory.
    let invoked = 0;
    const gatedBridge = createReminderBridge({
      getState: () => ({
        view: currentView,
        active: activeScope
          ? ({ getScope: () => activeScope } as unknown as ProfileSync)
          : undefined,
        connection: {} as DesktopConnection,
        credential: "tok",
        accessVersion,
      }),
      readTaskHistory: async () => {
        invoked++;
        return [];
      },
    });

    currentView = makeProfileView(snap, { reconnecting: true });
    expect(await gatedBridge.pollRemindersForRange(window)).toEqual([]);

    currentView = makeProfileView(snap, { signingOut: true });
    expect(await gatedBridge.pollRemindersForRange(window)).toEqual([]);

    currentView = makeProfileView(
      makeSnapshot([makeTask(dueTaskA)], 11, "snap-2"),
    );
    expect(await gatedBridge.pollRemindersForRange(window)).toEqual([]);

    currentView = makeProfileView(snap);
    activeScope = { profile: homeProfile } as unknown as SyncedProfileScope;
    expect(await gatedBridge.pollRemindersForRange(window)).toEqual([]);

    const ac = new AbortController();
    ac.abort();
    activeScope = scope;
    expect(await gatedBridge.pollRemindersForRange(window, ac.signal)).toEqual(
      [],
    );
    expect(invoked).toBe(0);
  });

  it("serializes synchronous snapshot notifications, caches reminded dues against AuthChanged, recovers on reconnect, and clears on generation reset", {
    timeout: 5_000,
  }, async () => {
    const taskA = makeTask(dueTaskA);
    const taskB = makeTask(dueTaskB);
    let snap = makeSnapshot([taskA, taskB], 10, "initial");
    let view: View = makeProfileView(snap);
    const listeners = new Set<() => void>();
    const delivered: ReminderDelivery[] = [];
    const scannedWindows: Array<{
      fromSeq: number;
      toSeq: number;
      taskIds: readonly string[];
    }> = [];

    const publish = (next: View) => {
      view = next;
      for (const listener of [...listeners]) listener();
    };

    const unsub = subscribeSnapshotReminders({
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getView: () => view,
      pollRemindersForRange: async (window) => {
        scannedWindows.push({
          fromSeq: window.fromSeq,
          toSeq: window.toSeq,
          taskIds: window.candidates.map((c) => c.taskId),
        });
        if (window.fromSeq === 10 && window.toSeq === 11) {
          return [
            {
              seq: 11,
              generation: window.generation,
              profileId: workProfile,
              taskId: dueTaskA,
              dueAt: "2026-11-24T12:00:00.000Z",
              title: "First reminder",
            },
          ];
        }
        if (window.fromSeq === 12 && window.toSeq === 15) {
          return [
            {
              seq: 14,
              generation: window.generation,
              profileId: workProfile,
              taskId: dueTaskB,
              dueAt: "2026-11-24T12:00:00.000Z",
              title: "Recovered after reconnect",
            },
          ];
        }
        return [];
      },
      onReminder: async (event) => {
        delivered.push(event);
      },
    });

    // Back-to-back empty patches (10->11 reminder on A, 11->12 no-op).
    snap = applyMust(snap, makeEmptyPatch(snap, 11));
    publish(makeProfileView(snap));
    snap = applyMust(snap, makeEmptyPatch(snap, 12));
    publish(makeProfileView(snap));
    await flushMicrotasks();

    expect(delivered.map((d) => `${d.seq}:${d.taskId}`)).toEqual([
      `11:${dueTaskA}`,
    ]);
    // Once taskA was cached in seq 10->11, follow-up scan only queries taskB.
    expect(scannedWindows).toEqual([
      { fromSeq: 10, toSeq: 11, taskIds: [dueTaskA, dueTaskB] },
      { fromSeq: 11, toSeq: 12, taskIds: [dueTaskB] },
    ]);

    // Reconnect pauses then finishes at seq 15: missed range (12, 15] recovers taskB cleanly.
    publish(makeProfileView(snap, { reconnecting: true }));
    snap = makeSnapshot([taskA, taskB], 15, "initial");
    publish(makeProfileView(snap, { reconnecting: false }));
    await flushMicrotasks();

    expect(delivered.map((d) => `${d.seq}:${d.taskId}`)).toEqual([
      `11:${dueTaskA}`,
      `14:${dueTaskB}`,
    ]);

    // Once both taskA and taskB are cached, subsequent empty AuthChanged patch (15->16) makes 0 polls.
    const callsBeforeAuth = scannedWindows.length;
    snap = applyMust(snap, makeEmptyPatch(snap, 16));
    publish(makeProfileView(snap));
    await flushMicrotasks();
    expect(scannedWindows.length).toBe(callsBeforeAuth);

    // Generation reset (Restore) clears cached dues so taskA & taskB can remind again in snap-2.
    snap = makeSnapshot([taskA, taskB], 1, "snap-2");
    publish(makeProfileView(snap));
    snap = applyMust(snap, makeEmptyPatch(snap, 2));
    publish(makeProfileView(snap));
    await flushMicrotasks();

    expect(scannedWindows.at(-1)).toEqual({
      fromSeq: 1,
      toSeq: 2,
      taskIds: [dueTaskA, dueTaskB],
    });

    unsub();
  });

  it("detects and delivers ReminderFired when a single-seq patch also updates catalog metadata", {
    timeout: 5_000,
  }, async () => {
    const taskA = makeTask(dueTaskA);
    const prev = makeSnapshot([taskA], 10, "initial");

    // 1. Single-seq patch updating catalog metadata (e.g. overdue tick) keeps tasks ref-equal.
    const catalogUpdatedPatch = makeEmptyPatch(prev, 11, {
      catalog: {
        ...prev.catalog,
        counts: { ...prev.catalog.counts, overdue: 1 },
        views: {
          ...prev.catalog.views,
          overdue: [{ name: "Overdue", task_ids: [dueTaskA] }],
        },
      },
    });
    const catalogChangedNext = applyMust(prev, catalogUpdatedPatch);
    expect(catalogChangedNext.catalog).not.toBe(prev.catalog);
    expect(catalogChangedNext.tasks).toBe(prev.tasks);
    expect(detectReminderScanWindow(prev, catalogChangedNext)).toEqual({
      profileId: workProfile,
      generation: "initial",
      fromSeq: 10,
      toSeq: 11,
      candidates: [{ taskId: dueTaskA, dueKeys: ["2026-11-24T12:00:00.000Z"] }],
    });

    // 2. Single-seq patch re-emitting identical task versions alongside catalog update also scans.
    const sameVersionUpsertedNext = applyMust(
      prev,
      makeEmptyPatch(prev, 11, {
        tasks: { upserted: [makeTask(dueTaskA)], removed: [] },
        catalog: catalogUpdatedPatch.catalog,
      }),
    );
    expect(sameVersionUpsertedNext.tasks).not.toBe(prev.tasks);
    expect(sameVersionUpsertedNext.catalog).not.toBe(prev.catalog);
    expect(detectReminderScanWindow(prev, sameVersionUpsertedNext)).toEqual({
      profileId: workProfile,
      generation: "initial",
      fromSeq: 10,
      toSeq: 11,
      candidates: [{ taskId: dueTaskA, dueKeys: ["2026-11-24T12:00:00.000Z"] }],
    });

    // 3. Single-seq patch changing dependencies (with tasks unchanged) still skips polling.
    const depChangedNext = applyMust(
      prev,
      makeEmptyPatch(prev, 11, {
        dependencies: {
          added: [
            {
              dependent_id: dueTaskA,
              blocker_id: dueTaskB,
              created_at: at,
            } as unknown as NonNullable<Patch["dependencies"]["added"]>[number],
          ],
          removed: [],
        },
      }),
    );
    expect(detectReminderScanWindow(prev, depChangedNext)).toBeUndefined();

    // 4. End-to-end subscribeSnapshotReminders polls and delivers ReminderFired on catalog update.
    let snap = prev;
    let view: View = makeProfileView(snap);
    const listeners = new Set<() => void>();
    const delivered: ReminderDelivery[] = [];
    const scanned: Array<{ fromSeq: number; toSeq: number }> = [];

    const unsub = subscribeSnapshotReminders({
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getView: () => view,
      pollRemindersForRange: async (window) => {
        scanned.push({ fromSeq: window.fromSeq, toSeq: window.toSeq });
        return [
          {
            seq: 11,
            generation: window.generation,
            profileId: workProfile,
            taskId: dueTaskA,
            dueAt: "2026-11-24T12:00:00.000Z",
            title: "Overdue catalog tick reminder",
          },
        ];
      },
      onReminder: async (event) => {
        delivered.push(event);
      },
    });

    snap = applyMust(snap, catalogUpdatedPatch);
    view = makeProfileView(snap);
    for (const listener of [...listeners]) listener();
    await flushMicrotasks();

    expect(scanned).toEqual([{ fromSeq: 10, toSeq: 11 }]);
    expect(delivered).toEqual([
      {
        seq: 11,
        generation: "initial",
        profileId: workProfile,
        taskId: dueTaskA,
        dueAt: "2026-11-24T12:00:00.000Z",
        title: "Overdue catalog tick reminder",
      },
    ]);

    unsub();
  });
});
