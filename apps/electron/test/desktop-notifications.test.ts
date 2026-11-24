import { describe, expect, it } from "@effect/vitest";
import type { WebContents } from "electron";
import {
  channels,
  type NotificationOpenEvent,
  type NotificationStatus,
  type ReminderNotificationInput,
} from "../desktop/bridge.ts";
import { desktopTransport } from "../desktop/endpoint.ts";
import { installBridge } from "../desktop/ipc.ts";
import {
  createElectronNotificationAdapter,
  createNotificationController,
  createScratchNotificationAdapter,
  formatReminderBody,
  type NativeNotificationHandle,
  type NativeNotificationOptions,
  NOTIFICATION_FAILURE_GUIDANCE,
  NOTIFICATION_UNSUPPORTED_GUIDANCE,
  type NotificationAdapter,
  validateClearGenerationInput,
  validateReminderNotificationInput,
  validateTestNotificationInput,
} from "../desktop/notifications.ts";

function fakeNotificationAdapter(supported = true) {
  const handles: Array<{
    options: NativeNotificationOptions;
    shown: number;
    closed: number;
    emit(event: "click" | "close" | "show"): void;
    emitFailed(error?: string): void;
  }> = [];
  let throwOnShow = false;

  const adapter: NotificationAdapter = {
    isSupported: () => supported,
    create(options) {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const entry = {
        options,
        shown: 0,
        closed: 0,
        emit(event: "click" | "close" | "show") {
          for (const fn of [...(listeners[event] ?? [])]) fn();
        },
        emitFailed(error = "permission denied") {
          for (const fn of [...(listeners.failed ?? [])]) fn({}, error);
        },
      };
      handles.push(entry);
      const handle: NativeNotificationHandle = {
        show() {
          entry.shown++;
          if (throwOnShow) throw new Error("os show failure");
        },
        close() {
          entry.closed++;
        },
        on(event, listener) {
          const list = listeners[event] ?? [];
          list.push(listener as (...args: unknown[]) => void);
          listeners[event] = list;
        },
      };
      return handle;
    },
  };

  return {
    adapter,
    handles,
    setThrowOnShow(next: boolean) {
      throwOnShow = next;
    },
  };
}

const sampleReminder: ReminderNotificationInput = {
  seq: 11,
  generation: "initial",
  profileId: "work",
  profileName: "Work",
  taskId: "task-1",
  title: "Due today",
  dueAt: "2026-11-20T10:05:00.000Z",
};

describe("desktop notifications controller", () => {
  it("delivers ReminderFired once per sequence with Task title, Due now + Profile body, and default sound", () => {
    const fake = fakeNotificationAdapter(true);
    let focuses = 0;
    const controller = createNotificationController({
      adapter: fake.adapter,
      focusWindow: () => {
        focuses++;
      },
    });

    expect(controller.getStatus()).toEqual({
      enabled: true,
      supported: true,
      permission: "granted",
    });

    const first = controller.showReminder(sampleReminder);
    expect(first).toEqual({ kind: "shown", id: "reminder-1" });
    expect(fake.handles).toHaveLength(1);
    expect(fake.handles[0]?.options).toEqual({
      title: "Due today",
      body: "Due now · Work",
      silent: false,
    });
    expect(fake.handles[0]?.shown).toBe(1);
    expect(controller.activeCount()).toBe(1);

    expect(controller.showReminder(sampleReminder)).toEqual({
      kind: "duplicate",
    });
    expect(fake.handles).toHaveLength(1);

    const nextSeq = controller.showReminder({
      ...sampleReminder,
      seq: 12,
      profileName: "   ",
    });
    expect(nextSeq).toEqual({ kind: "shown", id: "reminder-2" });
    expect(fake.handles[1]?.options.body).toBe(
      formatReminderBody("   ", "work"),
    );
    expect(fake.handles[1]?.options.body).toBe("Due now · work");
    expect(controller.activeCount()).toBe(2);
    expect(focuses).toBe(0);
  });

  it("focuses the window, clears tracking, and emits click metadata once on notification click", () => {
    const fake = fakeNotificationAdapter(true);
    let focuses = 0;
    const opened: NotificationOpenEvent[] = [];
    const controller = createNotificationController({
      adapter: fake.adapter,
      focusWindow: () => {
        focuses++;
      },
    });
    controller.subscribeOpened((event) => opened.push(event));

    expect(controller.showReminder(sampleReminder).kind).toBe("shown");
    fake.handles[0]?.emit("click");

    expect(focuses).toBe(1);
    expect(controller.activeCount()).toBe(0);
    expect(opened).toEqual([
      {
        id: "reminder-1",
        kind: "reminder",
        profileId: "work",
        taskId: "task-1",
        seq: 11,
        title: "Due today",
      },
    ]);

    fake.handles[0]?.emit("click");
    expect(focuses).toBe(1);
    expect(opened).toHaveLength(1);
  });

  it("surfaces guidance and clears tracked notification on sync or async failure, recovering on show", () => {
    const fake = fakeNotificationAdapter(true);
    const statuses: NotificationStatus[] = [];
    const controller = createNotificationController({
      adapter: fake.adapter,
      focusWindow: () => {},
    });
    controller.subscribeStatusChanged((status) => statuses.push(status));

    expect(controller.showReminder(sampleReminder)).toEqual({
      kind: "shown",
      id: "reminder-1",
    });
    fake.handles[0]?.emitFailed("denied");

    expect(controller.activeCount()).toBe(0);
    expect(controller.getStatus()).toEqual({
      enabled: true,
      supported: true,
      permission: "denied",
      failureGuidance: NOTIFICATION_FAILURE_GUIDANCE,
    });
    expect(statuses.at(-1)?.failureGuidance).toBe(
      NOTIFICATION_FAILURE_GUIDANCE,
    );

    // Failed sequence is no longer marked delivered, so retry can deliver once OS recovers.
    fake.setThrowOnShow(true);
    expect(controller.showReminder(sampleReminder)).toEqual({
      kind: "failed",
      message: NOTIFICATION_FAILURE_GUIDANCE,
    });
    expect(controller.activeCount()).toBe(0);

    fake.setThrowOnShow(false);
    expect(controller.showReminder(sampleReminder)).toEqual({
      kind: "shown",
      id: "reminder-3",
    });
    expect(controller.getStatus()).toEqual({
      enabled: true,
      supported: true,
      permission: "granted",
    });
  });

  it("closes outstanding notifications on restore clear and allows the same seq in a new generation", () => {
    const fake = fakeNotificationAdapter(true);
    const controller = createNotificationController({
      adapter: fake.adapter,
      focusWindow: () => {},
    });

    expect(controller.showReminder(sampleReminder).kind).toBe("shown");
    expect(controller.showTest({ profileName: "Work" }).kind).toBe("shown");
    expect(controller.activeCount()).toBe(2);

    controller.clear("snap-2");
    expect(controller.activeCount()).toBe(0);
    expect(fake.handles[0]?.closed).toBe(1);
    expect(fake.handles[1]?.closed).toBe(1);

    expect(
      controller.showReminder({ ...sampleReminder, generation: "snap-2" }),
    ).toEqual({
      kind: "shown",
      id: "reminder-3",
    });
    // Switching generations directly also closes previous outstanding notifications.
    expect(
      controller.showReminder({ ...sampleReminder, generation: "snap-3" }),
    ).toEqual({
      kind: "shown",
      id: "reminder-4",
    });
    expect(fake.handles[2]?.closed).toBe(1);
    expect(controller.activeCount()).toBe(1);
  });

  it("closes active notifications when paused and reports unsupported platforms accurately", () => {
    const fake = fakeNotificationAdapter(true);
    const controller = createNotificationController({
      adapter: fake.adapter,
      focusWindow: () => {},
    });
    controller.showReminder(sampleReminder);
    expect(controller.setEnabled(false)).toEqual({
      enabled: false,
      supported: true,
      permission: "denied",
    });
    expect(controller.activeCount()).toBe(0);
    expect(fake.handles[0]?.closed).toBe(1);
    expect(controller.showReminder({ ...sampleReminder, seq: 15 })).toEqual({
      kind: "disabled",
    });
    expect(controller.showTest()).toEqual({ kind: "disabled" });

    const unsupported = createNotificationController({
      adapter: fakeNotificationAdapter(false).adapter,
      focusWindow: () => {},
    });
    expect(unsupported.getStatus()).toEqual({
      enabled: false,
      supported: false,
      permission: "unsupported",
      failureGuidance: NOTIFICATION_UNSUPPORTED_GUIDANCE,
    });
    expect(unsupported.showReminder(sampleReminder)).toEqual({
      kind: "unsupported",
      message: NOTIFICATION_UNSUPPORTED_GUIDANCE,
    });
    expect(unsupported.showTest()).toEqual({
      kind: "unsupported",
      message: NOTIFICATION_UNSUPPORTED_GUIDANCE,
    });
  });

  it("uses scratch and Electron adapters cleanly without emitting secrets or touching OS notifications", () => {
    const events: Record<string, unknown>[] = [];
    const scratchAdapter = createScratchNotificationAdapter((event) =>
      events.push(event),
    );
    const controller = createNotificationController({
      adapter: scratchAdapter,
      focusWindow: () => {},
    });
    expect(
      controller.showReminder({
        ...sampleReminder,
        title: "Secret passphrase note",
      }),
    ).toEqual({ kind: "shown", id: "reminder-1" });
    expect(events).toEqual([{ action: "show", silent: false }]);
    expect(JSON.stringify(events)).not.toContain("Secret passphrase");
    controller.clear();
    expect(events).toEqual([
      { action: "show", silent: false },
      { action: "close" },
    ]);

    const seenCtor: NativeNotificationOptions[] = [];
    class FakeElectronNotification {
      static isSupported() {
        return true;
      }
      shown = 0;
      constructor(readonly options: NativeNotificationOptions) {
        seenCtor.push(options);
      }
      show() {
        this.shown++;
      }
      close() {}
      on() {
        return this;
      }
    }
    const electronAdapter = createElectronNotificationAdapter(
      FakeElectronNotification,
    );
    expect(electronAdapter.isSupported()).toBe(true);
    const handle = electronAdapter.create({
      title: "Reminder",
      body: "Due now · Work",
      silent: false,
    });
    handle.show();
    expect(seenCtor).toEqual([
      { title: "Reminder", body: "Due now · Work", silent: false },
    ]);
  });

  it("validates IPC notification payloads cleanly", () => {
    expect(validateReminderNotificationInput(sampleReminder)).toEqual(
      sampleReminder,
    );
    expect(() =>
      validateReminderNotificationInput({ ...sampleReminder, seq: 0 }),
    ).toThrow();
    expect(() =>
      validateReminderNotificationInput({ ...sampleReminder, title: "" }),
    ).toThrow();
    expect(() =>
      validateReminderNotificationInput({
        ...sampleReminder,
        title: "x".repeat(1025),
      }),
    ).toThrow();
    expect(validateTestNotificationInput(undefined)).toEqual({});
    expect(validateTestNotificationInput({ profileName: "Work" })).toEqual({
      profileName: "Work",
    });
    expect(() => validateTestNotificationInput([])).toThrow();
    expect(validateClearGenerationInput("initial")).toBe("initial");
    expect(() => validateClearGenerationInput("")).toThrow();
  });

  it("wires notification IPC handlers and teardown cleanly in installBridge", async () => {
    const entry = "file:///app/dist/renderer/index.html";
    const mainFrame = { url: entry };
    const handlers = new Map<
      string,
      (event: unknown, value: unknown) => Promise<unknown>
    >();
    const contentListeners = new Map<
      string,
      Array<(...args: unknown[]) => void>
    >();
    const sent: Array<{ channel: string; payload: unknown }> = [];
    let destroyed = false;

    const fakeContents = {
      mainFrame,
      isDestroyed: () => destroyed,
      ipc: {
        handle(
          channel: string,
          fn: (event: unknown, value: unknown) => Promise<unknown>,
        ) {
          handlers.set(channel, fn);
        },
      },
      send(channel: string, payload: unknown) {
        sent.push({ channel, payload });
      },
      on(event: string, fn: (...args: unknown[]) => void) {
        const list = contentListeners.get(event) ?? [];
        list.push(fn);
        contentListeners.set(event, list);
      },
      once(event: string, fn: (...args: unknown[]) => void) {
        this.on(event, fn);
      },
      setWindowOpenHandler() {},
      session: {
        webRequest: { onBeforeRequest() {} },
        on() {},
        setPermissionCheckHandler() {},
        setPermissionRequestHandler() {},
      },
    };

    const fake = fakeNotificationAdapter(true);
    let focuses = 0;
    const notifications = createNotificationController({
      adapter: fake.adapter,
      focusWindow: () => {
        focuses++;
      },
    });

    const policy = {
      entryPage: (url: string) => url === entry,
      allowRequest: () => false,
    };
    const transport = desktopTransport("/tmp/nonexistent-db-unused.db");
    installBridge({
      contents: fakeContents as unknown as WebContents,
      policy,
      transport,
      credentials: { read: () => null, store: () => {}, clear: () => {} },
      copyText: () => {},
      setCompact: () => {},
      notifications,
      observe: () => {},
    });

    const trustedEvent = { sender: fakeContents, senderFrame: mainFrame };
    const untrustedEvent = { sender: {}, senderFrame: mainFrame };

    await expect(
      handlers.get(channels.notificationStatus)?.(untrustedEvent, undefined),
    ).rejects.toThrow("Todo bridge refused an untrusted frame.");

    await expect(
      handlers.get(channels.notificationStatus)?.(trustedEvent, undefined),
    ).resolves.toEqual({
      enabled: true,
      supported: true,
      permission: "granted",
    });

    await expect(
      handlers.get(channels.notificationShowReminder)?.(
        trustedEvent,
        sampleReminder,
      ),
    ).resolves.toEqual({ kind: "shown", id: "reminder-1" });

    fake.handles[0]?.emit("click");
    expect(focuses).toBe(1);
    expect(sent).toContainEqual({
      channel: channels.notificationOpened,
      payload: {
        id: "reminder-1",
        kind: "reminder",
        profileId: "work",
        taskId: "task-1",
        seq: 11,
        title: "Due today",
      },
    });

    await handlers.get(channels.notificationShowTest)?.(trustedEvent, {
      profileName: "Work",
    });
    expect(notifications.activeCount()).toBe(1);

    // Navigation clears active notifications and closes frame.
    for (const fn of contentListeners.get("did-start-navigation") ?? []) {
      fn({ isMainFrame: true, isSameDocument: false });
    }
    expect(notifications.activeCount()).toBe(0);

    destroyed = true;
    for (const fn of contentListeners.get("destroyed") ?? []) {
      fn();
    }
  });
});
