import { Button } from "@ui-sdk/react/button";
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import {
  permissionBadgeLabel,
  permissionBadgeTone,
} from "./notification-state.ts";
import type { NotificationSettingsController } from "./use-notifications.ts";
import "./notification-settings.css";

export function NotificationSettings({
  controller,
  profileName,
  compact = false,
}: {
  readonly controller: NotificationSettingsController;
  readonly profileName: string;
  readonly compact?: boolean;
}) {
  const { status, busy, notice, error, recent, hostAvailable } =
    controller.state;
  const badgeTone = permissionBadgeTone(status);
  const badgeText = permissionBadgeLabel(status);
  const alertText = error ?? status.failureGuidance;
  const testDisabled =
    busy || !hostAvailable || !status.supported || !status.enabled;

  return (
    <section
      className="notification-settings"
      data-layout={compact ? "compact" : "full"}
      aria-labelledby="notifications-settings-title"
    >
      <div className="notification-settings-head">
        <div>
          <h2 id="notifications-settings-title">Notifications</h2>
          <p className="notification-settings-meta">
            Desktop alerts for due Task reminders.
          </p>
        </div>
        <div className="notification-settings-actions">
          <span
            className="notification-badge"
            data-tone={badgeTone}
            data-testid="notification-permission-badge"
          >
            {badgeText}
          </span>
          <Button
            type="button"
            data-variant="outline"
            data-testid="notification-test-button"
            disabled={testDisabled}
            onClick={(event) => {
              void controller.sendTest(profileName, event.nativeEvent);
            }}
          >
            Send test notification
          </Button>
        </div>
      </div>

      {alertText && (
        <div
          className="notification-settings-alert"
          role="alert"
          data-testid="notification-alert"
        >
          <p>{alertText}</p>
        </div>
      )}

      {notice && (
        <div
          className="notification-settings-banner"
          role="status"
          data-testid="notification-status"
        >
          <p>{notice}</p>
        </div>
      )}

      <Field className="notification-toggle-card">
        <div className="notification-toggle-copy">
          <FieldLabel>Desktop reminder notifications</FieldLabel>
          <FieldDescription>
            Deliver a native alert once per due reminder sequence across your
            signed-in Profiles.
          </FieldDescription>
        </div>
        <Switch
          aria-label="Desktop reminder notifications"
          data-testid="notification-permission-switch"
          checked={status.enabled}
          disabled={busy || !hostAvailable || !status.supported}
          onCheckedChange={(checked, details) => {
            void controller.setEnabled(checked, details.event);
          }}
        >
          <SwitchThumb />
        </Switch>
      </Field>

      <div className="notification-recent">
        <h3>Recent reminders</h3>
        {recent.length === 0 ? (
          <p
            className="notification-empty"
            data-testid="notification-recent-empty"
          >
            No reminders delivered in this session.
          </p>
        ) : (
          <ul
            className="notification-recent-list"
            data-testid="notification-recent-list"
          >
            {recent.map((item) => (
              <li key={item.id} className="notification-recent-row">
                <div className="notification-recent-copy">
                  <strong className="notification-recent-title">
                    {item.title}
                  </strong>
                  <span className="notification-recent-body">{item.body}</span>
                </div>
                <Button
                  type="button"
                  data-variant="outline"
                  data-testid="notification-open-button"
                  onClick={(event) => {
                    void controller.openNotification(item, event.nativeEvent);
                  }}
                >
                  Open
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
