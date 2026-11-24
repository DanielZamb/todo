import {
  formatReminderNotificationBody,
  type NotificationOpenEvent,
  type NotificationShowResult,
  type NotificationStatus,
  type ReminderNotificationInput,
} from "./bridge.ts";

export const NOTIFICATION_FAILURE_GUIDANCE =
  "Notifications could not be delivered. Enable notifications for Todo in System Settings > Notifications, then try again.";

export const NOTIFICATION_UNSUPPORTED_GUIDANCE =
  "Native notifications are not supported on this system.";

export { formatReminderNotificationBody as formatReminderBody };

export interface NativeNotificationHandle {
  show(): void;
  close(): void;
  on(event: "click", listener: () => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "show", listener: () => void): unknown;
  on(
    event: "failed",
    listener: (event: unknown, error: string) => void,
  ): unknown;
}

export type NativeNotificationOptions = {
  readonly title: string;
  readonly body: string;
  readonly silent: boolean;
};

export type NotificationAdapter = {
  isSupported(): boolean;
  create(options: NativeNotificationOptions): NativeNotificationHandle;
};

type ElectronNotificationConstructor = {
  isSupported(): boolean;
  new (
    options: NativeNotificationOptions,
  ): {
    show(): void;
    close(): void;
    on(event: "click", listener: () => void): unknown;
    on(event: "close", listener: () => void): unknown;
    on(event: "show", listener: () => void): unknown;
    on(
      event: "failed",
      listener: (event: unknown, error: string) => void,
    ): unknown;
  };
};

export function createElectronNotificationAdapter(
  NotificationCtor: ElectronNotificationConstructor,
): NotificationAdapter {
  return {
    isSupported: () => NotificationCtor.isSupported(),
    create(options) {
      const instance = new NotificationCtor(options);
      const on: NativeNotificationHandle["on"] = (
        event: "click" | "close" | "show" | "failed",
        listener: (() => void) | ((event: unknown, error: string) => void),
      ) => {
        if (event === "failed") {
          return instance.on(
            "failed",
            listener as (event: unknown, error: string) => void,
          );
        }
        if (event === "click")
          return instance.on("click", listener as () => void);
        if (event === "close")
          return instance.on("close", listener as () => void);
        return instance.on("show", listener as () => void);
      };
      return {
        show: () => instance.show(),
        close: () => instance.close(),
        on,
      };
    },
  };
}

export type ScratchNotificationRecord = NativeNotificationOptions & {
  readonly shown: boolean;
  readonly closed: boolean;
  triggerClick(): void;
  triggerFail(error?: string): void;
  triggerShow(): void;
};

export function createScratchNotificationAdapter(
  observe?: (event: Record<string, unknown>) => void,
  options?: { readonly supported?: boolean },
): NotificationAdapter & { readonly records: ScratchNotificationRecord[] } {
  const supported = options?.supported ?? true;
  const records: ScratchNotificationRecord[] = [];
  return {
    records,
    isSupported: () => supported,
    create(input) {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
      const emit = (event: string, ...args: unknown[]) => {
        for (const fn of [...(listeners[event] ?? [])]) fn(...args);
      };
      let shown = false;
      let closed = false;
      const record: ScratchNotificationRecord = {
        ...input,
        get shown() {
          return shown;
        },
        get closed() {
          return closed;
        },
        triggerClick() {
          emit("click");
        },
        triggerFail(error = "scratch notification failed") {
          emit("failed", {}, error);
        },
        triggerShow() {
          emit("show");
        },
      };
      records.push(record);
      return {
        show() {
          shown = true;
          observe?.({ action: "show", silent: input.silent });
          emit("show");
        },
        close() {
          if (closed) return;
          closed = true;
          observe?.({ action: "close" });
          emit("close");
        },
        on(event, listener) {
          const list = listeners[event] ?? [];
          list.push(listener as (...args: unknown[]) => void);
          listeners[event] = list;
        },
      };
    },
  };
}

export function createNotificationController({
  adapter,
  focusWindow,
  initialEnabled,
}: {
  readonly adapter: NotificationAdapter;
  readonly focusWindow: () => void;
  readonly initialEnabled?: boolean;
}) {
  const supported = Boolean(adapter.isSupported());
  let enabled = supported && (initialEnabled ?? true);
  let failureGuidance: string | undefined;
  let currentGeneration: string | undefined;
  const delivered = new Set<string>();
  const active = new Map<string, NativeNotificationHandle>();
  const openListeners = new Set<(event: NotificationOpenEvent) => void>();
  const statusListeners = new Set<(status: NotificationStatus) => void>();
  let counter = 0;

  function getStatus(): NotificationStatus {
    if (!supported) {
      return {
        enabled: false,
        supported: false,
        permission: "unsupported",
        failureGuidance: NOTIFICATION_UNSUPPORTED_GUIDANCE,
      };
    }
    return {
      enabled,
      supported: true,
      permission: enabled && !failureGuidance ? "granted" : "denied",
      ...(failureGuidance ? { failureGuidance } : {}),
    };
  }

  function emitStatus() {
    const status = getStatus();
    for (const listener of [...statusListeners]) {
      try {
        listener(status);
      } catch {
        // Listener isolation keeps notification state intact.
      }
    }
  }

  function emitOpened(event: NotificationOpenEvent) {
    for (const listener of [...openListeners]) {
      try {
        listener(event);
      } catch {
        // Listener isolation keeps notification state intact.
      }
    }
  }

  function closeAllActive() {
    const handles = [...active.values()];
    active.clear();
    for (const handle of handles) {
      try {
        handle.close();
      } catch {
        // Ignore platform close errors on teardown or restore.
      }
    }
  }

  function clear(nextGeneration?: string) {
    closeAllActive();
    delivered.clear();
    currentGeneration = nextGeneration;
  }

  function deliver(
    idPrefix: "reminder" | "test",
    options: NativeNotificationOptions,
    eventMeta: Omit<NotificationOpenEvent, "id">,
    dedupKey?: string,
  ): NotificationShowResult {
    if (!supported) {
      return {
        kind: "unsupported",
        message: NOTIFICATION_UNSUPPORTED_GUIDANCE,
      };
    }
    if (!enabled) return { kind: "disabled" };

    const handle = adapter.create(options);
    const id = `${idPrefix}-${++counter}`;
    active.set(id, handle);
    if (dedupKey !== undefined) delivered.add(dedupKey);
    let failed = false;

    const recordFailure = () => {
      failed = true;
      active.delete(id);
      if (dedupKey !== undefined) delivered.delete(dedupKey);
      failureGuidance = NOTIFICATION_FAILURE_GUIDANCE;
      emitStatus();
    };

    handle.on("click", () => {
      if (!active.has(id)) return;
      active.delete(id);
      focusWindow();
      emitOpened({ id, ...eventMeta });
    });
    handle.on("close", () => {
      active.delete(id);
    });
    handle.on("show", () => {
      if (!failureGuidance) return;
      failureGuidance = undefined;
      emitStatus();
    });
    handle.on("failed", recordFailure);

    try {
      handle.show();
    } catch {
      recordFailure();
      return { kind: "failed", message: NOTIFICATION_FAILURE_GUIDANCE };
    }

    if (failed) {
      return { kind: "failed", message: NOTIFICATION_FAILURE_GUIDANCE };
    }
    if (failureGuidance) {
      failureGuidance = undefined;
      emitStatus();
    }
    return { kind: "shown", id };
  }

  return {
    getStatus,
    setEnabled(next: boolean): NotificationStatus {
      if (!supported) {
        emitStatus();
        return getStatus();
      }
      enabled = next;
      if (next) failureGuidance = undefined;
      else closeAllActive();
      emitStatus();
      return getStatus();
    },
    showReminder(input: ReminderNotificationInput): NotificationShowResult {
      if (!supported) {
        return {
          kind: "unsupported",
          message: NOTIFICATION_UNSUPPORTED_GUIDANCE,
        };
      }
      if (!enabled) return { kind: "disabled" };
      if (
        currentGeneration !== undefined &&
        currentGeneration !== input.generation
      ) {
        clear(input.generation);
      } else {
        currentGeneration = input.generation;
      }
      const dedupKey = `${input.generation}:${input.profileId}:${input.seq}`;
      if (delivered.has(dedupKey)) return { kind: "duplicate" };

      return deliver(
        "reminder",
        {
          title: input.title,
          body: formatReminderNotificationBody(
            input.profileName,
            input.profileId,
          ),
          silent: false,
        },
        {
          kind: "reminder",
          profileId: input.profileId,
          taskId: input.taskId,
          seq: input.seq,
          title: input.title,
        },
        dedupKey,
      );
    },
    showTest(input?: {
      readonly profileName?: string;
    }): NotificationShowResult {
      const profileName = input?.profileName?.trim();
      const title = "Todo reminder test";
      return deliver(
        "test",
        {
          title,
          body: profileName
            ? `Notifications are enabled for ${profileName}.`
            : "Notifications are enabled for Todo.",
          silent: false,
        },
        { kind: "test", title },
      );
    },
    clear,
    focus() {
      focusWindow();
    },
    activeCount: () => active.size,
    subscribeOpened(listener: (event: NotificationOpenEvent) => void) {
      openListeners.add(listener);
      return () => {
        openListeners.delete(listener);
      };
    },
    subscribeStatusChanged(listener: (status: NotificationStatus) => void) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    dispose() {
      clear();
      openListeners.clear();
      statusListeners.clear();
    },
  };
}

export type NotificationController = ReturnType<
  typeof createNotificationController
>;

function boundedString(value: unknown, max: number, allowEmpty = false) {
  if (typeof value !== "string") {
    throw new Error("Todo notification payload received non-string field.");
  }
  if (!allowEmpty && value.length === 0) {
    throw new Error("Todo notification payload received empty field.");
  }
  if (value.length > max) {
    throw new Error("Todo notification payload exceeded length limit.");
  }
  return value;
}

export function validateReminderNotificationInput(
  value: unknown,
): ReminderNotificationInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Todo reminder notification payload must be an object.");
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.seq !== "number" ||
    !Number.isSafeInteger(record.seq) ||
    record.seq < 1
  ) {
    throw new Error("Todo reminder notification sequence must be >= 1.");
  }
  return {
    seq: record.seq,
    generation: boundedString(record.generation, 256),
    profileId: boundedString(record.profileId, 200),
    profileName: boundedString(record.profileName, 200, true),
    taskId: boundedString(record.taskId, 200),
    title: boundedString(record.title, 1024),
    dueAt: boundedString(record.dueAt, 128),
  };
}

export function validateTestNotificationInput(value: unknown): {
  readonly profileName?: string;
} {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Todo test notification payload must be an object.");
  }
  const record = value as Record<string, unknown>;
  if (record.profileName === undefined) return {};
  return { profileName: boundedString(record.profileName, 200, true) };
}

export function validateClearGenerationInput(
  value: unknown,
): string | undefined {
  if (value === undefined) return undefined;
  return boundedString(value, 256);
}
