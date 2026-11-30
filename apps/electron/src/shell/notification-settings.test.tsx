import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  DesktopBridge,
  NotificationOpenEvent,
  NotificationStatus,
} from "../../desktop/bridge.ts";
import { NOTIFICATION_FAILURE_GUIDANCE } from "../../desktop/notifications.ts";
import type { ShellProfiler } from "./interaction.ts";
import { NotificationSettings } from "./notification-settings.tsx";
import {
  createNotificationControllerState,
  type NotificationNavigationResult,
  type NotificationUiState,
  TEST_NOTIFICATION_CONFIRMATION,
  TEST_NOTIFICATION_GUIDANCE,
  TEST_NOTIFICATION_NOTICE,
} from "./notification-state.ts";
import type { NotificationSettingsController } from "./use-notifications.ts";

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeUiController(
  state: NotificationUiState,
): NotificationSettingsController {
  return {
    state,
    setEnabled: async () => {},
    sendTest: async () => {},
    openNotification: async () => {},
    dismissActiveReminder: () => {},
  };
}

function createFakeProfiler() {
  const started: Array<{ category: unknown; id: number }> = [];
  const committed: Array<{ id: number; outcome: string }> = [];
  const ended: Array<{ id: number; outcome: string }> = [];
  let nextId = 0;

  const profiler = {
    startInteraction(category: unknown) {
      const id = ++nextId;
      started.push({ category, id });
      return {
        request: () => ({}),
        resultCommitted(details: { outcome?: string }) {
          committed.push({ id, outcome: details.outcome ?? "unknown" });
        },
        end(outcome: string) {
          ended.push({ id, outcome });
        },
      };
    },
  } as unknown as ShellProfiler;

  return { profiler, started, committed, ended };
}

it("renders NotificationSettings enabled, disabled, unsupported, recent items, and alerts with @ui-sdk/react primitives", () => {
  const enabledHtml = renderToStaticMarkup(
    <NotificationSettings
      profileName="Work"
      controller={makeUiController({
        hostAvailable: true,
        busy: false,
        status: { enabled: true, supported: true, permission: "granted" },
        notice: "Desktop reminder notifications enabled.",
        recent: [
          {
            id: "reminder-1",
            kind: "reminder",
            title: "Submit taxes",
            body: "Due now · Work",
            profileId: "work",
            taskId: "task-1",
            seq: 12,
            generation: "initial",
          },
        ],
      })}
    />,
  );
  expect(enabledHtml).toContain("Notifications");
  expect(enabledHtml).not.toContain(
    'data-testid="notification-permission-badge"',
  );
  expect(enabledHtml).toContain('role="switch"');
  expect(enabledHtml).toContain('aria-checked="true"');
  expect(enabledHtml).toContain('data-testid="notification-test-button"');
  expect(enabledHtml).not.toMatch(
    /data-testid="notification-test-button"[^>]*disabled=""/,
  );
  expect(enabledHtml).toContain("Submit taxes");
  expect(enabledHtml).toContain("Due now · Work");
  expect(enabledHtml).toContain('data-testid="notification-open-button"');
  expect(enabledHtml).toContain('role="status"');

  const testAndLiveHtml = renderToStaticMarkup(
    <NotificationSettings
      profileName="Work"
      controller={makeUiController({
        hostAvailable: true,
        busy: false,
        status: { enabled: true, supported: true, permission: "granted" },
        activeReminder: {
          id: "rem-live-1",
          kind: "reminder",
          title: "Overdue reminder audit alert",
          body: "Due now · Work",
          profileId: "work",
          taskId: "task-live-1",
          seq: 13,
          generation: "initial",
        },
        recent: [
          {
            id: "test-1",
            kind: "test",
            title: "Todo reminder test",
            body: "Notifications are enabled for Work.",
            profileName: "Work",
          },
        ],
      })}
    />,
  );
  expect(testAndLiveHtml).toContain('data-testid="notification-live-alert"');
  expect(testAndLiveHtml).toContain("Overdue reminder audit alert");
  expect(testAndLiveHtml).toContain('data-testid="notification-live-open"');
  expect(testAndLiveHtml).toContain('data-testid="notification-live-dismiss"');
  expect(testAndLiveHtml).toContain('data-testid="notification-test-tag"');
  expect(testAndLiveHtml).not.toContain(
    'data-testid="notification-open-button"',
  );

  const disabledHtml = renderToStaticMarkup(
    <NotificationSettings
      profileName="Work"
      controller={makeUiController({
        hostAvailable: true,
        busy: false,
        status: {
          enabled: false,
          supported: true,
          permission: "denied",
          failureGuidance: NOTIFICATION_FAILURE_GUIDANCE,
        },
        error: NOTIFICATION_FAILURE_GUIDANCE,
        recent: [],
      })}
    />,
  );
  expect(disabledHtml).toContain('data-testid="notification-permission-badge"');
  expect(disabledHtml).toContain("Action needed");
  expect(disabledHtml).toContain('aria-checked="false"');
  expect(disabledHtml).toMatch(
    /data-testid="notification-test-button"[^>]*disabled=""/,
  );
  expect(disabledHtml).toContain('role="alert"');
  expect(disabledHtml).toContain("No reminders delivered in this session.");

  const cleanDisabledHtml = renderToStaticMarkup(
    <NotificationSettings
      profileName="Work"
      controller={makeUiController({
        hostAvailable: true,
        busy: false,
        status: { enabled: false, supported: true, permission: "denied" },
        recent: [],
      })}
    />,
  );
  expect(cleanDisabledHtml).not.toContain(
    'data-testid="notification-permission-badge"',
  );

  const unsupportedHtml = renderToStaticMarkup(
    <NotificationSettings
      profileName="Work"
      controller={makeUiController({
        hostAvailable: false,
        busy: false,
        status: {
          enabled: false,
          supported: false,
          permission: "unsupported",
          failureGuidance: "Native notifications are not supported.",
        },
        recent: [],
      })}
    />,
  );
  expect(unsupportedHtml).toContain("Unavailable");
  expect(unsupportedHtml).toContain("Native notifications are not supported.");

  const testFeedbackHtml = renderToStaticMarkup(
    <NotificationSettings
      profileName="Work"
      controller={makeUiController({
        hostAvailable: true,
        busy: false,
        status: { enabled: true, supported: true, permission: "granted" },
        notice: TEST_NOTIFICATION_NOTICE,
        recent: [
          {
            id: "test-1",
            kind: "test",
            title: "Todo reminder test",
            body: "Notifications are enabled for Work.",
            profileName: "Work",
          },
        ],
      })}
    />,
  );
  expect(testFeedbackHtml).toContain('data-testid="notification-status"');
  expect(testFeedbackHtml).toContain('data-kind="test"');
  expect(testFeedbackHtml).toContain(TEST_NOTIFICATION_CONFIRMATION);
  expect(testFeedbackHtml).toContain(
    'data-testid="notification-test-guidance"',
  );
  expect(testFeedbackHtml).toContain("System Settings &gt; Notifications");
  expect(testFeedbackHtml).toContain("Focus");
  expect(testFeedbackHtml).toContain("asynchronously");
});

it("manages I28 notificationPermission, testNotification, and openNotification lifecycles and receipts", async () => {
  const prof = createFakeProfiler();
  let activeProfile: string | undefined = "work";
  let navResult: NotificationNavigationResult = "same-profile";
  const navigated: Array<{ profileId: string; taskId: string }> = [];
  let focuses = 0;
  const cleared: Array<string | undefined> = [];

  const permDeferred = deferred<NotificationStatus>();
  let permCalls = 0;
  let testMode: "shown" | "disabled" | "failed" = "shown";

  const bridge: Pick<DesktopBridge, "notifications"> = {
    notifications: {
      status: async () => ({
        enabled: true,
        supported: true,
        permission: "granted",
      }),
      setEnabled: async (next) => {
        permCalls++;
        if (permCalls === 1) return permDeferred.promise;
        return {
          enabled: next,
          supported: true,
          permission: next ? "granted" : "denied",
        };
      },
      showReminder: async (input) => ({
        kind: "shown",
        id: `rem-${input.seq}`,
      }),
      showTest: async () => {
        if (testMode === "disabled") return { kind: "disabled" };
        if (testMode === "failed") {
          return { kind: "failed", message: NOTIFICATION_FAILURE_GUIDANCE };
        }
        return { kind: "shown", id: "test-1" };
      },
      clear: async (generation) => {
        cleared.push(generation);
      },
      focus: async () => {
        focuses++;
      },
      onOpened: () => () => {},
      onStatusChanged: () => () => {},
    },
  };

  const controller = createNotificationControllerState({
    bridge,
    profiler: prof.profiler,
    isCompact: () => false,
    onNavigateToTask: (profileId, taskId) => {
      navigated.push({ profileId, taskId });
      return navResult;
    },
  });

  // 1. Overlapping notificationPermission supersedes the first once without double-ending.
  const firstPerm = controller.setEnabled(false);
  expect(prof.started[0]?.category).toEqual({
    inventory_id: "I28",
    subtype: "notificationPermission",
  });
  const secondPerm = controller.setEnabled(true);
  expect(prof.ended).toEqual([{ id: 1, outcome: "superseded" }]);

  permDeferred.resolve({
    enabled: false,
    supported: true,
    permission: "denied",
  });
  await Promise.all([firstPerm, secondPerm]);
  expect(controller.getState().status.enabled).toBe(true);
  expect(prof.ended).toHaveLength(1);

  const permReceipts = controller.takeReadyReceipts(activeProfile, false);
  expect(permReceipts).toHaveLength(1);
  expect(permReceipts[0]?.outcome).toBe("completed");
  permReceipts[0]?.interaction.end(permReceipts[0].outcome);

  // 2. testNotification covers shown feedback + macOS guidance and failure guidance paths.
  await controller.sendTest("Work");
  expect(prof.started.at(-1)?.category).toEqual({
    inventory_id: "I28",
    subtype: "testNotification",
  });
  expect(controller.getState().notice).toBe(TEST_NOTIFICATION_NOTICE);
  expect(controller.getState().notice).toContain(
    TEST_NOTIFICATION_CONFIRMATION,
  );
  expect(controller.getState().notice).toContain(TEST_NOTIFICATION_GUIDANCE);
  expect(controller.getState().recent[0]).toMatchObject({
    id: "test-1",
    kind: "test",
    title: "Todo reminder test",
  });
  const testReceipts = controller.takeReadyReceipts(activeProfile, false);
  expect(testReceipts[0]?.outcome).toBe("completed");
  testReceipts[0]?.interaction.end("completed");

  // Asynchronous status push with failureGuidance clears any stale test notice.
  controller.applyStatusPush({
    enabled: true,
    supported: true,
    permission: "denied",
    failureGuidance: NOTIFICATION_FAILURE_GUIDANCE,
  });
  expect(controller.getState().notice).toBeUndefined();

  testMode = "failed";
  await controller.sendTest("Work");
  expect(controller.getState().error).toBe(NOTIFICATION_FAILURE_GUIDANCE);
  const failedTestReceipts = controller.takeReadyReceipts(activeProfile, false);
  expect(failedTestReceipts[0]?.outcome).toBe("failed");
  failedTestReceipts[0]?.interaction.end("failed");

  // 3. Reminder delivery, cross-profile openNotification gating, missing-profile failure, and generation reset.
  await controller.handleReminder(
    {
      seq: 21,
      generation: "initial",
      profileId: "home" as never,
      taskId: "t-home" as never,
      dueAt: "2026-11-24T12:00:00.000Z",
      title: "Water plants",
    },
    "Home",
  );
  expect(controller.getState().recent[0]).toMatchObject({
    id: "rem-21",
    body: "Due now · Home",
    generation: "initial",
  });
  expect(controller.getState().activeReminder).toMatchObject({
    id: "rem-21",
    title: "Water plants",
  });

  controller.dismissActiveReminder();
  expect(controller.getState().activeReminder).toBeUndefined();

  await controller.handleReminder(
    {
      seq: 21,
      generation: "initial",
      profileId: "home" as never,
      taskId: "t-home" as never,
      dueAt: "2026-11-24T12:00:00.000Z",
      title: "Water plants",
    },
    "Home",
  );
  expect(controller.getState().activeReminder?.id).toBe("rem-21");

  navResult = "switching-profile";
  const openEvent: NotificationOpenEvent = {
    id: "rem-21",
    kind: "reminder",
    profileId: "home",
    taskId: "t-home",
    seq: 21,
    title: "Water plants",
  };
  await controller.openNotification(openEvent);
  expect(controller.getState().activeReminder).toBeUndefined();
  expect(focuses).toBe(1);
  expect(navigated.at(-1)).toEqual({ profileId: "home", taskId: "t-home" });
  expect(controller.takeReadyReceipts("work", false)).toHaveLength(0);
  activeProfile = "home";
  const openReceipts = controller.takeReadyReceipts(activeProfile, false);
  expect(openReceipts).toHaveLength(1);
  expect(openReceipts[0]?.outcome).toBe("completed");
  openReceipts[0]?.interaction.end("completed");

  navResult = "missing-profile";
  await controller.openNotification(openEvent, undefined, { fromNative: true });
  expect(focuses).toBe(1);
  const missingReceipts = controller.takeReadyReceipts(activeProfile, false);
  expect(missingReceipts[0]?.outcome).toBe("failed");
  missingReceipts[0]?.interaction.end("failed");

  controller.handleGenerationReset("snap-2", false);
  expect(cleared).toContain("snap-2");
  expect(
    controller
      .getState()
      .recent.some((entry) => entry.generation === "initial"),
  ).toBe(false);

  // 4. dispose() supersedes any in-flight interaction once cleanly.
  let releasePendingTest!: (r: { kind: "shown"; id: string }) => void;
  bridge.notifications = {
    status: async () => ({
      enabled: true,
      supported: true,
      permission: "granted",
    }),
    setEnabled: async (enabled) => ({
      enabled,
      supported: true,
      permission: enabled ? "granted" : "denied",
    }),
    showReminder: async () => ({ kind: "disabled" }),
    showTest: () =>
      new Promise((resolve) => {
        releasePendingTest = resolve;
      }),
    clear: async () => {},
    focus: async () => {},
    onOpened: () => () => {},
    onStatusChanged: () => () => {},
  };
  const danglingTest = controller.sendTest("Work");
  const danglingId = prof.started.at(-1)?.id;
  controller.dispose();
  releasePendingTest({ kind: "shown", id: "test-99" });
  await danglingTest;
  expect(prof.ended.filter((entry) => entry.id === danglingId)).toEqual([
    { id: danglingId, outcome: "superseded" },
  ]);
});

it("defines every CSS custom property used in notification-settings.css in index.css with zero warning/popover tokens", async () => {
  const loadText = async (path: string) =>
    await (await fetch(new URL(path, import.meta.url))).text();

  const indexCss = await loadText("../index.css");
  const settingsCss = await loadText("./notification-settings.css");

  const definedTokens = new Set(
    [...indexCss.matchAll(/--([a-z0-9-]+)\s*:/giu)].map((m) => `--${m[1]}`),
  );
  const usedTokens = new Set(
    [...settingsCss.matchAll(/var\(\s*(--[a-z0-9-]+)/giu)].map((m) => m[1]),
  );

  expect(usedTokens.size).toBeGreaterThan(0);
  const undefinedTokens = [...usedTokens].filter(
    (token) => !definedTokens.has(token),
  );
  expect(undefinedTokens).toEqual([]);
  expect(settingsCss).not.toMatch(/--(?:tint-)?warning|--popover/u);
});

it("recovers across React StrictMode dispose -> activate remount and fences stale pre-dispose promises", async () => {
  const prof = createFakeProfiler();
  const navigated: Array<{ profileId: string; taskId: string }> = [];
  let stateChanges = 0;

  const staleStatus = deferred<NotificationStatus>();
  const stalePerm = deferred<NotificationStatus>();
  const staleTest = deferred<{ kind: "shown"; id: string }>();
  const staleReminder = deferred<{ kind: "shown"; id: string }>();
  const staleFocus = deferred<void>();

  let mount = 1;
  const bridge: Pick<DesktopBridge, "notifications"> = {
    notifications: {
      status: async () =>
        mount === 1
          ? staleStatus.promise
          : { enabled: false, supported: true, permission: "denied" },
      setEnabled: async (next) =>
        mount === 1
          ? stalePerm.promise
          : {
              enabled: next,
              supported: true,
              permission: next ? "granted" : "denied",
            },
      showReminder: async (input) =>
        mount === 1
          ? staleReminder.promise
          : { kind: "shown", id: `rem-${input.seq}` },
      showTest: async () =>
        mount === 1 ? staleTest.promise : { kind: "shown", id: "test-2" },
      clear: async () => {},
      focus: async () => (mount === 1 ? staleFocus.promise : undefined),
      onOpened: () => () => {},
      onStatusChanged: () => () => {},
    },
  };

  const controller = createNotificationControllerState({
    bridge,
    profiler: prof.profiler,
    isCompact: () => false,
    onNavigateToTask: (profileId, taskId) => {
      navigated.push({ profileId, taskId });
      return "same-profile";
    },
    onStateChange: () => {
      stateChanges++;
    },
  });

  // Mount #1 starts all 5 async flows, leaving UI busy and 3 interactions in flight.
  const pStatus = controller.loadStatus();
  const pPerm = controller.setEnabled(true);
  const pTest = controller.sendTest("Work");
  const pOpen = controller.openNotification({
    id: "rem-1",
    kind: "reminder",
    profileId: "work",
    taskId: "t-1",
    seq: 1,
    title: "Old",
  });
  const pReminder = controller.handleReminder(
    {
      seq: 1,
      generation: "initial",
      profileId: "work" as never,
      taskId: "t-1" as never,
      dueAt: "2026-11-24T12:00:00.000Z",
      title: "Stale reminder",
    },
    "Work",
  );
  expect(controller.getState().busy).toBe(true);

  // StrictMode simulated unmount disposes, bumps epoch, resets busy, supersedes interactions once.
  controller.dispose();
  expect(controller.getState().busy).toBe(false);
  expect(prof.ended).toEqual([
    { id: 1, outcome: "superseded" },
    { id: 2, outcome: "superseded" },
    { id: 3, outcome: "superseded" },
  ]);

  // StrictMode remount activates the controller and starts Mount #2 operations.
  mount = 2;
  controller.activate();
  const changesBeforeStale = stateChanges;

  staleStatus.resolve({
    enabled: true,
    supported: true,
    permission: "granted",
  });
  stalePerm.resolve({
    enabled: false,
    supported: true,
    permission: "denied",
  });
  staleTest.resolve({ kind: "shown", id: "stale-test" });
  staleReminder.resolve({ kind: "shown", id: "stale-rem" });
  staleFocus.resolve();
  await Promise.all([pStatus, pPerm, pTest, pOpen, pReminder]);

  expect(stateChanges).toBe(changesBeforeStale);
  expect(controller.getState().recent).toEqual([]);
  expect(navigated).toEqual([]);
  expect(prof.ended).toHaveLength(3);

  // Mount #2 operations all succeed cleanly after activate().
  await controller.loadStatus();
  expect(controller.getState().status.enabled).toBe(false);

  await controller.setEnabled(true);
  expect(controller.getState().status.enabled).toBe(true);
  expect(controller.getState().notice).toBe(
    "Desktop reminder notifications enabled.",
  );

  await controller.sendTest("Work");
  expect(controller.getState().recent[0]?.id).toBe("test-2");

  await controller.handleReminder(
    {
      seq: 22,
      generation: "initial",
      profileId: "work" as never,
      taskId: "t-22" as never,
      dueAt: "2026-11-24T12:05:00.000Z",
      title: "Live reminder after remount",
    },
    "Work",
  );
  expect(controller.getState().recent[0]).toMatchObject({
    id: "rem-22",
    title: "Live reminder after remount",
  });

  await controller.openNotification({
    id: "rem-22",
    kind: "reminder",
    profileId: "work",
    taskId: "t-22",
    seq: 22,
    title: "Live reminder after remount",
  });
  expect(navigated).toEqual([{ profileId: "work", taskId: "t-22" }]);

  const receipts = controller.takeReadyReceipts("work", false);
  expect(receipts.map((entry) => [entry.slot, entry.outcome])).toEqual([
    ["permission", "completed"],
    ["test", "completed"],
    ["open", "completed"],
  ]);
  for (const receipt of receipts) {
    receipt.interaction.end(receipt.outcome);
  }
});
