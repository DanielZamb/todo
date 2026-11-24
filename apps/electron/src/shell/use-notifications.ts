import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  DesktopBridge,
  NotificationOpenEvent,
} from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { subscribeSnapshotReminders } from "../session/session-reminders.ts";
import type { ProfileId } from "../session/session-types.ts";
import { commitLayout, type ShellProfiler } from "./interaction.ts";
import {
  createNotificationControllerState,
  type NotificationNavigationResult,
  type NotificationUiState,
} from "./notification-state.ts";

export type NotificationSettingsController = {
  readonly state: NotificationUiState;
  readonly closeSettingsSignal?: number | undefined;
  setEnabled(next: boolean, event?: Event): Promise<void>;
  sendTest(profileName: string | undefined, event?: Event): Promise<void>;
  openNotification(
    item: Pick<
      NotificationOpenEvent,
      "id" | "kind" | "profileId" | "taskId" | "seq" | "title"
    >,
    event?: Event,
  ): Promise<void>;
  dismissActiveReminder?: () => void;
};

export function useDesktopNotifications({
  bridge,
  session,
  state,
  profiler,
  rootRef,
  isCompact,
  closeSettingsSignal,
  onOpenTask,
}: {
  readonly bridge: Pick<DesktopBridge, "notifications">;
  readonly session: Pick<
    DesktopSession,
    "subscribe" | "getView" | "pollRemindersForRange"
  >;
  readonly state: ReturnType<DesktopSession["getView"]>;
  readonly profiler: ShellProfiler | undefined;
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly isCompact: () => boolean;
  readonly closeSettingsSignal?: number | undefined;
  readonly onOpenTask: (
    profileId: string,
    taskId: string,
    event: Event | undefined,
  ) => NotificationNavigationResult;
}): NotificationSettingsController {
  const onOpenTaskRef = useRef(onOpenTask);
  onOpenTaskRef.current = onOpenTask;
  const isCompactRef = useRef(isCompact);
  isCompactRef.current = isCompact;

  const activeProfileId: ProfileId | undefined =
    state.kind === "profile" ? state.snapshot.profile_id : undefined;
  const activeGeneration =
    state.kind === "profile" ? state.snapshot.through.generation : undefined;
  const profilesRef = useRef(
    state.kind === "profile" || state.kind === "choosing" ? state.profiles : [],
  );
  if (state.kind === "profile" || state.kind === "choosing") {
    profilesRef.current = state.profiles;
  }

  const controllerRef = useRef<ReturnType<
    typeof createNotificationControllerState
  > | null>(null);
  const [, setVersion] = useState(0);
  if (controllerRef.current === null) {
    controllerRef.current = createNotificationControllerState({
      bridge,
      profiler,
      isCompact: () => isCompactRef.current(),
      onNavigateToTask: (profileId, taskId, event) =>
        onOpenTaskRef.current(profileId, taskId, event),
      onStateChange: () => {
        setVersion((value) => value + 1);
      },
    });
  }
  const controller = controllerRef.current;

  useEffect(() => {
    controller.activate();
    void controller.loadStatus();
    const unsubOpen = bridge.notifications?.onOpened((event) => {
      void controller.openNotification(event, undefined, { fromNative: true });
    });
    const unsubStatus = bridge.notifications?.onStatusChanged((status) => {
      controller.applyStatusPush(status);
    });
    return () => {
      unsubOpen?.();
      unsubStatus?.();
      controller.dispose();
    };
  }, [bridge, controller]);

  const prevGenerationRef = useRef<string | undefined>(undefined);
  const sessionLost =
    state.kind === "signedOut" ||
    state.kind === "unavailable" ||
    Boolean(state.signingOut);

  useEffect(() => {
    if (sessionLost) {
      if (prevGenerationRef.current !== undefined) {
        prevGenerationRef.current = undefined;
        controller.handleGenerationReset(undefined, true);
      }
      return;
    }
    if (
      activeGeneration !== undefined &&
      activeGeneration !== prevGenerationRef.current
    ) {
      prevGenerationRef.current = activeGeneration;
      controller.handleGenerationReset(activeGeneration, false);
    }
  }, [controller, activeGeneration, sessionLost]);

  useEffect(() => {
    if (
      typeof session.subscribe !== "function" ||
      typeof session.getView !== "function" ||
      typeof session.pollRemindersForRange !== "function"
    ) {
      return;
    }
    return subscribeSnapshotReminders({
      subscribe: (listener) => session.subscribe(listener),
      getView: () => session.getView(),
      pollRemindersForRange: (window, signal) =>
        session.pollRemindersForRange(window, signal),
      onReminder: async (delivery) => {
        const profileName =
          profilesRef.current.find((entry) => entry.id === delivery.profileId)
            ?.name ?? delivery.profileId;
        await controller.handleReminder(delivery, profileName);
      },
    });
  }, [session, controller]);

  useLayoutEffect(() => {
    const ready = controller.takeReadyReceipts(activeProfileId, sessionLost);
    if (ready.length === 0) return;
    rootRef.current?.getBoundingClientRect();
    for (const receipt of ready) {
      commitLayout(receipt.interaction, receipt.outcome);
    }
  });

  return {
    state: controller.getState(),
    ...(closeSettingsSignal !== undefined ? { closeSettingsSignal } : {}),
    setEnabled: (next, event) => controller.setEnabled(next, event),
    sendTest: (profileName, event) => controller.sendTest(profileName, event),
    openNotification: (item, event) => controller.openNotification(item, event),
    dismissActiveReminder: () => controller.dismissActiveReminder(),
  };
}
