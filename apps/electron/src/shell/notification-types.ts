import type { NotificationStatus } from "../../desktop/bridge.ts";
import type { ShellInteraction } from "./interaction.ts";

export const MAX_RECENT_NOTIFICATIONS = 10;

export const UNAVAILABLE_HOST_STATUS: NotificationStatus = {
  enabled: false,
  supported: false,
  permission: "unsupported",
  failureGuidance: "Desktop notifications are unavailable in this host.",
};

export type DeliveredNotificationItem = {
  readonly id: string;
  readonly kind: "reminder" | "test";
  readonly title: string;
  readonly body: string;
  readonly profileId?: string;
  readonly profileName?: string;
  readonly taskId?: string;
  readonly seq?: number;
  readonly generation?: string;
};

export type NotificationNavigationResult =
  | "same-profile"
  | "switching-profile"
  | "missing-profile";

export type NotificationUiState = {
  readonly status: NotificationStatus;
  readonly busy: boolean;
  readonly notice?: string;
  readonly error?: string;
  readonly activeReminder?: DeliveredNotificationItem;
  readonly recent: readonly DeliveredNotificationItem[];
  readonly hostAvailable: boolean;
};

export type NotificationReceipt = {
  readonly slot: "permission" | "test" | "open";
  readonly interaction: ShellInteraction;
  readonly outcome: "completed" | "failed";
  readonly targetProfileId?: string;
};

export function appendRecentNotification(
  list: readonly DeliveredNotificationItem[],
  item: DeliveredNotificationItem,
): readonly DeliveredNotificationItem[] {
  const deduped = list.filter((entry) => entry.id !== item.id);
  return [item, ...deduped].slice(0, MAX_RECENT_NOTIFICATIONS);
}

export function filterRecentForGeneration(
  list: readonly DeliveredNotificationItem[],
  generation: string,
): readonly DeliveredNotificationItem[] {
  return list.filter(
    (entry) => entry.kind !== "reminder" || entry.generation === generation,
  );
}

export function permissionBadgeLabel(status: NotificationStatus) {
  if (!status.supported || status.permission === "unsupported")
    return "Unavailable";
  if (
    status.failureGuidance ||
    (status.enabled && status.permission !== "granted")
  )
    return "Action needed";
  return status.enabled ? "Enabled" : "Disabled";
}

export function permissionBadgeTone(
  status: NotificationStatus,
): "active" | "muted" | "error" {
  if (!status.supported || status.permission === "unsupported") return "muted";
  if (status.failureGuidance) return "error";
  return status.enabled ? "active" : "muted";
}

/** Shows the header badge only for exceptional states that need user attention, avoiding redundant Enabled/Disabled pills beside the Switch. */
export function shouldShowPermissionBadge(status: NotificationStatus): boolean {
  if (!status.supported || status.permission === "unsupported") return true;
  if (status.failureGuidance) return true;
  return status.enabled && status.permission !== "granted";
}

/** Only live Task reminders carry a target Task that Open can navigate to; synthetic test notifications stay non-navigable. */
export function canOpenNotificationItem(
  item: Pick<DeliveredNotificationItem, "kind" | "profileId" | "taskId">,
): boolean {
  return item.kind === "reminder" && Boolean(item.profileId && item.taskId);
}
