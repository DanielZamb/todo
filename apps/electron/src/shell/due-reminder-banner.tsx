import { Button } from "@ui-sdk/react/button";
import { Icon } from "./icons.tsx";
import { canOpenNotificationItem } from "./notification-state.ts";
import type { NotificationSettingsController } from "./use-notifications.ts";
import "./notification-settings.css";

export function DueReminderBanner({
  controller,
}: {
  readonly controller: NotificationSettingsController;
}) {
  const activeReminder = controller.state.activeReminder;
  if (!activeReminder) return null;

  return (
    <aside
      className="due-reminder-banner"
      aria-label="Due reminder"
      data-testid="due-reminder-banner"
    >
      <div
        className="due-reminder-banner-inner"
        role="status"
        aria-live="polite"
      >
        <span className="due-reminder-banner-icon" aria-hidden="true">
          <Icon name="overdue" />
        </span>
        <div className="due-reminder-banner-copy">
          <span className="due-reminder-banner-eyebrow">Due reminder</span>
          <strong
            className="due-reminder-banner-title"
            data-testid="due-reminder-banner-title"
          >
            {activeReminder.title}
          </strong>
          <span
            className="due-reminder-banner-body"
            data-testid="due-reminder-banner-body"
          >
            {activeReminder.body}
          </span>
        </div>
        <div className="due-reminder-banner-actions">
          {canOpenNotificationItem(activeReminder) && (
            <Button
              type="button"
              data-variant="solid"
              data-testid="due-reminder-banner-open"
              onClick={(event) => {
                void controller.openNotification(
                  activeReminder,
                  event.nativeEvent,
                );
              }}
            >
              Open task
            </Button>
          )}
          <Button
            type="button"
            data-variant="outline"
            data-testid="due-reminder-banner-dismiss"
            onClick={() => controller.dismissActiveReminder?.()}
          >
            Dismiss
          </Button>
        </div>
      </div>
    </aside>
  );
}
