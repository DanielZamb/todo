import {
  type DesktopBridge,
  formatReminderNotificationBody,
  type NotificationOpenEvent,
  type NotificationStatus,
} from "../../desktop/bridge.ts";
import type { ReminderDelivery } from "../session/session-reminders.ts";
import {
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "./interaction.ts";
import { notificationInteraction } from "./notification-interactions.ts";
import {
  appendRecentNotification,
  type DeliveredNotificationItem,
  filterRecentForGeneration,
  type NotificationNavigationResult,
  type NotificationReceipt,
  type NotificationUiState,
  UNAVAILABLE_HOST_STATUS,
} from "./notification-types.ts";

export {
  appendRecentNotification,
  canOpenNotificationItem,
  type DeliveredNotificationItem,
  filterRecentForGeneration,
  MAX_RECENT_NOTIFICATIONS,
  type NotificationNavigationResult,
  type NotificationReceipt,
  type NotificationUiState,
  permissionBadgeLabel,
  permissionBadgeTone,
  shouldShowPermissionBadge,
  UNAVAILABLE_HOST_STATUS,
} from "./notification-types.ts";

export const TEST_NOTIFICATION_CONFIRMATION =
  "Test notification requested — handed off to Notification Center.";
export const TEST_NOTIFICATION_GUIDANCE =
  "macOS Notification Center delivers alerts asynchronously. If no banner appears, allow alerts for Todo in System Settings > Notifications and check Focus or Do Not Disturb.";
export const TEST_NOTIFICATION_NOTICE = `${TEST_NOTIFICATION_CONFIRMATION} ${TEST_NOTIFICATION_GUIDANCE}`;

type InteractionSlot = "permission" | "test" | "open";

type InFlightSlot = {
  readonly id: number;
  readonly interaction: ShellInteraction | undefined;
};

export function createNotificationControllerState({
  bridge,
  profiler,
  isCompact,
  onNavigateToTask,
  onStateChange,
}: {
  readonly bridge: Pick<DesktopBridge, "notifications">;
  readonly profiler?: ShellProfiler;
  readonly isCompact: () => boolean;
  readonly onNavigateToTask: (
    profileId: string,
    taskId: string,
    event: Event | undefined,
  ) => NotificationNavigationResult;
  readonly onStateChange?: (next: NotificationUiState) => void;
}) {
  const hostAvailable = bridge.notifications !== undefined;
  let state: NotificationUiState = {
    status: hostAvailable
      ? { enabled: true, supported: true, permission: "granted" }
      : UNAVAILABLE_HOST_STATUS,
    busy: false,
    recent: [],
    hostAvailable,
  };
  let disposed = false;
  let lifecycleEpoch = 0;
  let statusRequestGen = 0;
  let seq = 0;
  const inFlight: Record<InteractionSlot, InFlightSlot | undefined> = {
    permission: undefined,
    test: undefined,
    open: undefined,
  };
  const pendingReceipts: NotificationReceipt[] = [];

  function publish(
    patch: Partial<NotificationUiState>,
    clear?: {
      readonly error?: boolean;
      readonly notice?: boolean;
      readonly activeReminder?: boolean;
    },
  ) {
    if (disposed) return;
    let next: NotificationUiState = { ...state, ...patch };
    if (clear?.error) {
      const { error: _ignoredError, ...rest } = next;
      next = rest;
    }
    if (clear?.notice) {
      const { notice: _ignoredNotice, ...rest } = next;
      next = rest;
    }
    if (clear?.activeReminder) {
      const { activeReminder: _ignoredActive, ...rest } = next;
      next = rest;
    }
    state = next;
    onStateChange?.(state);
  }

  function supersedeSlot(slot: InteractionSlot) {
    const active = inFlight[slot];
    if (active) {
      inFlight[slot] = undefined;
      active.interaction?.end("superseded");
    }
    for (let i = pendingReceipts.length - 1; i >= 0; i--) {
      if (pendingReceipts[i]?.slot === slot) {
        const [removed] = pendingReceipts.splice(i, 1);
        removed?.interaction.end("superseded");
      }
    }
  }

  function beginInteraction(
    slot: InteractionSlot,
    category: (typeof notificationInteraction)[keyof typeof notificationInteraction],
    event: Event | undefined,
  ) {
    supersedeSlot(slot);
    const id = ++seq;
    const interaction = profiler?.startInteraction(category, {
      mode: isCompact() ? "compact" : "full",
      input_kind: inputKind(event),
    });
    inFlight[slot] = { id, interaction };
    return { id, interaction };
  }

  function settleInteraction(
    slot: InteractionSlot,
    id: number,
    outcome: "completed" | "failed",
    patch: Partial<NotificationUiState>,
    targetProfileId?: string,
    clear?: {
      readonly error?: boolean;
      readonly notice?: boolean;
      readonly activeReminder?: boolean;
    },
  ) {
    if (disposed || inFlight[slot]?.id !== id) return false;
    const interaction = inFlight[slot]?.interaction;
    inFlight[slot] = undefined;
    if (interaction) {
      pendingReceipts.push({
        slot,
        interaction,
        outcome,
        ...(targetProfileId !== undefined ? { targetProfileId } : {}),
      });
    }
    publish(patch, clear);
    return true;
  }

  return {
    getState: () => state,

    async loadStatus() {
      const api = bridge.notifications;
      if (!api || disposed) return;
      const epoch = lifecycleEpoch;
      const gen = ++statusRequestGen;
      try {
        const nextStatus = await api.status();
        if (disposed || epoch !== lifecycleEpoch || gen !== statusRequestGen) {
          return;
        }
        publish({ status: nextStatus });
      } catch {
        if (disposed || epoch !== lifecycleEpoch || gen !== statusRequestGen) {
          return;
        }
        publish({
          status: UNAVAILABLE_HOST_STATUS,
          error: "Could not read notification status.",
        });
      }
    },

    applyStatusPush(status: NotificationStatus) {
      if (disposed) return;
      statusRequestGen++;
      publish(
        { status },
        status.failureGuidance ? { notice: true } : undefined,
      );
    },

    async handleReminder(event: ReminderDelivery, profileName: string) {
      const api = bridge.notifications;
      if (!api || disposed) return;
      const epoch = lifecycleEpoch;
      try {
        const result = await api.showReminder({
          seq: event.seq,
          generation: event.generation,
          profileId: event.profileId,
          profileName,
          taskId: event.taskId,
          title: event.title,
          dueAt: event.dueAt,
        });
        if (disposed || epoch !== lifecycleEpoch) return;
        if (result.kind === "shown") {
          const delivered: DeliveredNotificationItem = {
            id: result.id,
            kind: "reminder",
            title: event.title,
            body: formatReminderNotificationBody(profileName, event.profileId),
            profileId: event.profileId,
            profileName,
            taskId: event.taskId,
            seq: event.seq,
            generation: event.generation,
          };
          publish({
            activeReminder: delivered,
            recent: appendRecentNotification(state.recent, delivered),
          });
        } else if (result.kind === "failed" || result.kind === "unsupported") {
          publish({
            status: {
              ...state.status,
              permission:
                result.kind === "unsupported" ? "unsupported" : "denied",
              failureGuidance: result.message,
            },
            error: result.message,
          });
        }
      } catch {
        if (disposed || epoch !== lifecycleEpoch) return;
        publish({ error: "Could not deliver reminder notification." });
      }
    },

    handleGenerationReset(nextGeneration?: string, clearAllRecent = false) {
      if (disposed) return;
      void bridge.notifications?.clear(nextGeneration).catch(() => {});
      const nextRecent = clearAllRecent
        ? []
        : nextGeneration !== undefined
          ? filterRecentForGeneration(state.recent, nextGeneration)
          : state.recent;
      const keepActive =
        !clearAllRecent &&
        state.activeReminder !== undefined &&
        (nextGeneration === undefined ||
          state.activeReminder.kind !== "reminder" ||
          state.activeReminder.generation === nextGeneration);
      if (
        nextRecent !== state.recent ||
        clearAllRecent ||
        (!keepActive && state.activeReminder !== undefined)
      ) {
        const next: NotificationUiState = {
          status: state.status,
          busy: state.busy,
          recent: nextRecent,
          hostAvailable: state.hostAvailable,
          ...(keepActive && state.activeReminder !== undefined
            ? { activeReminder: state.activeReminder }
            : {}),
          ...(state.status.failureGuidance
            ? { error: state.status.failureGuidance }
            : {}),
        };
        state = next;
        onStateChange?.(state);
      }
    },

    dismissActiveReminder() {
      if (disposed || state.activeReminder === undefined) return;
      publish({}, { activeReminder: true });
    },

    async setEnabled(next: boolean, event?: Event) {
      const { id } = beginInteraction(
        "permission",
        notificationInteraction.notificationPermission,
        event,
      );
      const api = bridge.notifications;
      if (!api) {
        settleInteraction("permission", id, "failed", {
          busy: false,
          status: UNAVAILABLE_HOST_STATUS,
          error: UNAVAILABLE_HOST_STATUS.failureGuidance,
        });
        return;
      }
      const epoch = lifecycleEpoch;
      publish({ busy: true });
      try {
        statusRequestGen++;
        const updated = await api.setEnabled(next);
        if (
          disposed ||
          epoch !== lifecycleEpoch ||
          inFlight.permission?.id !== id
        ) {
          return;
        }
        const notice = updated.supported
          ? updated.enabled
            ? "Desktop reminder notifications enabled."
            : "Desktop reminder notifications paused."
          : undefined;
        settleInteraction(
          "permission",
          id,
          updated.supported ? "completed" : "failed",
          {
            busy: false,
            status: updated,
            ...(updated.failureGuidance
              ? { error: updated.failureGuidance }
              : {}),
            ...(notice !== undefined ? { notice } : {}),
          },
          undefined,
          { error: !updated.failureGuidance, notice: notice === undefined },
        );
      } catch {
        if (
          disposed ||
          epoch !== lifecycleEpoch ||
          inFlight.permission?.id !== id
        ) {
          return;
        }
        settleInteraction("permission", id, "failed", {
          busy: false,
          error: "Could not update notification settings.",
        });
      }
    },

    async sendTest(profileName: string | undefined, event?: Event) {
      const { id } = beginInteraction(
        "test",
        notificationInteraction.testNotification,
        event,
      );
      const api = bridge.notifications;
      if (!api) {
        settleInteraction("test", id, "failed", {
          busy: false,
          status: UNAVAILABLE_HOST_STATUS,
          error: UNAVAILABLE_HOST_STATUS.failureGuidance,
        });
        return;
      }
      const epoch = lifecycleEpoch;
      publish({ busy: true });
      try {
        const result = await api.showTest(
          profileName === undefined ? undefined : { profileName },
        );
        if (disposed || epoch !== lifecycleEpoch || inFlight.test?.id !== id) {
          return;
        }
        if (result.kind === "shown") {
          const item: DeliveredNotificationItem = {
            id: result.id,
            kind: "test",
            title: "Todo reminder test",
            body: profileName?.trim()
              ? `Notifications are enabled for ${profileName.trim()}.`
              : "Notifications are enabled for Todo.",
            ...(profileName !== undefined ? { profileName } : {}),
          };
          const { failureGuidance: _g, ...statusRest } = state.status;
          const cleanStatus: NotificationStatus = {
            ...statusRest,
            permission: state.status.enabled ? "granted" : "denied",
          };
          settleInteraction(
            "test",
            id,
            "completed",
            {
              busy: false,
              status: cleanStatus,
              notice: TEST_NOTIFICATION_NOTICE,
              recent: appendRecentNotification(state.recent, item),
            },
            undefined,
            { error: true },
          );
          return;
        }
        if (result.kind === "disabled") {
          settleInteraction(
            "test",
            id,
            "failed",
            {
              busy: false,
              error: "Enable desktop reminder notifications before testing.",
            },
            undefined,
            { notice: true },
          );
          return;
        }
        if (result.kind === "failed" || result.kind === "unsupported") {
          settleInteraction(
            "test",
            id,
            "failed",
            {
              busy: false,
              status: {
                ...state.status,
                permission:
                  result.kind === "unsupported" ? "unsupported" : "denied",
                failureGuidance: result.message,
              },
              error: result.message,
            },
            undefined,
            { notice: true },
          );
          return;
        }
        settleInteraction("test", id, "completed", { busy: false });
      } catch {
        if (disposed || epoch !== lifecycleEpoch || inFlight.test?.id !== id) {
          return;
        }
        settleInteraction("test", id, "failed", {
          busy: false,
          error: "Could not send a test notification.",
        });
      }
    },

    async openNotification(
      item: Pick<
        NotificationOpenEvent,
        "id" | "kind" | "profileId" | "taskId" | "seq" | "title"
      >,
      event?: Event,
      options?: { readonly fromNative?: boolean },
    ) {
      const { id } = beginInteraction(
        "open",
        notificationInteraction.openNotification,
        event,
      );
      const epoch = lifecycleEpoch;
      if (!options?.fromNative && bridge.notifications) {
        try {
          await bridge.notifications.focus();
        } catch {
          if (
            disposed ||
            epoch !== lifecycleEpoch ||
            inFlight.open?.id !== id
          ) {
            return;
          }
          settleInteraction("open", id, "failed", {
            error: "Could not focus the Todo window.",
          });
          return;
        }
      }
      if (disposed || epoch !== lifecycleEpoch || inFlight.open?.id !== id) {
        return;
      }

      if (item.kind === "reminder" && item.profileId && item.taskId) {
        const nav = onNavigateToTask(item.profileId, item.taskId, event);
        if (nav === "missing-profile") {
          settleInteraction(
            "open",
            id,
            "failed",
            {
              error: "That notification's Profile is no longer available.",
            },
            undefined,
            { notice: true },
          );
          return;
        }
        settleInteraction(
          "open",
          id,
          "completed",
          { notice: `Opened "${item.title}".` },
          item.profileId,
          {
            error: true,
            activeReminder: state.activeReminder?.id === item.id,
          },
        );
        return;
      }

      settleInteraction(
        "open",
        id,
        "completed",
        {
          notice: "Opened test notification.",
        },
        undefined,
        { error: true },
      );
    },

    takeReadyReceipts(
      activeProfileId: string | undefined,
      sessionLost: boolean,
    ): readonly NotificationReceipt[] {
      if (pendingReceipts.length === 0) return [];
      const ready: NotificationReceipt[] = [];
      for (let i = 0; i < pendingReceipts.length; ) {
        const entry = pendingReceipts[i];
        if (!entry) {
          pendingReceipts.splice(i, 1);
          continue;
        }
        if (sessionLost && entry.targetProfileId !== undefined) {
          pendingReceipts.splice(i, 1);
          ready.push({ ...entry, outcome: "failed" });
          continue;
        }
        if (
          entry.targetProfileId === undefined ||
          entry.targetProfileId === activeProfileId
        ) {
          pendingReceipts.splice(i, 1);
          ready.push(entry);
          continue;
        }
        i++;
      }
      return ready;
    },

    activate() {
      disposed = false;
    },

    dispose() {
      disposed = true;
      lifecycleEpoch++;
      statusRequestGen++;
      if (state.busy) {
        state = { ...state, busy: false };
      }
      supersedeSlot("permission");
      supersedeSlot("test");
      supersedeSlot("open");
      for (const remaining of pendingReceipts.splice(0)) {
        remaining.interaction.end("superseded");
      }
    },
  };
}

export type NotificationControllerHandle = ReturnType<
  typeof createNotificationControllerState
>;
