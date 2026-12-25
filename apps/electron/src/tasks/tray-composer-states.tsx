import { Button } from "@ui-sdk/react/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import type { ReactNode } from "react";
import type { DesktopSession } from "../App.tsx";
import type { Profile, ProfileId } from "../session/session-types.ts";
import { profileDisplayLabel } from "../settings/reachability-settings.tsx";
import { Icon } from "../shell/icons.tsx";
import { inputKind } from "../shell/interaction.ts";
import { LostAddNotice, SlowAnswerNotice } from "./quick-add-recovery.tsx";
import { WriteFeedback } from "./task-editor.tsx";
import type { useTaskWrite } from "./task-write.ts";

type SessionView = ReturnType<DesktopSession["getView"]>;

export const trayCompactInput = (event?: Event) => ({
  input: inputKind(event),
  compact: true,
});

/** Renders the profile selector in the Tray Quick Add header. */
export function TrayProfileSelect(props: {
  readonly profile: ProfileId;
  readonly profiles: readonly Pick<Profile, "id" | "name">[];
  readonly activeProfile: Pick<Profile, "id" | "name">;
  readonly disabled: boolean;
  readonly onSelect: (next: ProfileId, event?: Event) => void;
}) {
  return (
    <Select
      value={props.profile}
      disabled={props.disabled}
      onValueChange={(next, details) => {
        if (typeof next === "string" && next !== props.profile) {
          props.onSelect(next as ProfileId, details.event);
        }
      }}
    >
      <SelectTrigger
        className="tray-profile-trigger"
        aria-label="Profile"
        data-testid="tray-profile-select"
        disabled={props.disabled}
      >
        <SelectValue>
          {profileDisplayLabel(props.profiles, props.activeProfile)}
        </SelectValue>
        <Icon name="chevronDown" />
      </SelectTrigger>
      <SelectContent className="tray-profile-content">
        {props.profiles.map((entry) => (
          <SelectItem
            key={entry.id}
            value={entry.id}
            className="tray-profile-item"
          >
            <SelectItemText>
              {profileDisplayLabel(props.profiles, entry)}
            </SelectItemText>
            <SelectItemIndicator>
              <Icon name="check" />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Renders the shared Quick Add header row and close button. */
export function TrayHeader(props: {
  readonly onClose: () => void;
  readonly disabled?: boolean;
  readonly actions?: ReactNode;
}) {
  return (
    <header className="tray-composer-head">
      <h1>Quick add</h1>
      <div className="tray-composer-head-actions">
        {props.actions}
        <Button
          type="button"
          className="tray-close-btn"
          aria-label="Close quick add"
          disabled={props.disabled}
          onClick={props.onClose}
        >
          <Icon name="close" />
        </Button>
      </div>
    </header>
  );
}

/** Renders parse, reconnect, and write feedback banners below QuickAddLine. */
export function TrayQuickAddNotices(props: {
  readonly parseBusy: boolean;
  readonly canWrite: boolean;
  readonly reconnecting: boolean;
  readonly signingOut: boolean;
  readonly connectionError?: string | undefined;
  readonly parseError?: string | undefined;
  readonly handoffError?: string | undefined;
  readonly hasParseQuickAdd: boolean;
  readonly busy: boolean;
  readonly effectiveCanWrite: boolean;
  readonly unknown: boolean;
  readonly writeState: ReturnType<typeof useTaskWrite>["state"];
  readonly onReconnect: (event: Event) => void;
  readonly onRetryParse: () => void;
  readonly onStopWaiting: () => void;
  readonly onInList: () => void;
  readonly onAddAgain: (event: Event) => void;
}) {
  return (
    <>
      {props.parseBusy && (
        <span className="sr-only" role="status">
          Parsing quick add…
        </span>
      )}
      {!props.canWrite && !props.reconnecting && !props.signingOut && (
        <div className="tray-offline-bar" role="status">
          <span>{props.connectionError ?? "Offline (read only)"}</span>
          <Button
            type="button"
            data-variant="outline"
            onClick={(e) => props.onReconnect(e.nativeEvent)}
          >
            Reconnect
          </Button>
        </div>
      )}
      {props.reconnecting && (
        <p className="tray-status-line" role="status">
          Reconnecting…
        </p>
      )}
      {(props.parseError ||
        props.handoffError ||
        props.writeState.kind !== "settled" ||
        props.unknown) && (
        <div className="quick-notices">
          {props.parseError && (
            <div className="quick-parse-error">
              <p role="alert">{props.parseError}</p>
              {props.hasParseQuickAdd && (
                <Button
                  type="button"
                  data-variant="outline"
                  disabled={
                    props.busy ||
                    props.parseBusy ||
                    !props.effectiveCanWrite ||
                    props.unknown
                  }
                  onClick={props.onRetryParse}
                >
                  Retry
                </Button>
              )}
            </div>
          )}
          {props.handoffError && <p role="alert">{props.handoffError}</p>}
          {props.writeState.kind !== "settled" && !props.unknown && (
            <WriteFeedback state={props.writeState} pending={props.busy} />
          )}
          {props.busy && <SlowAnswerNotice stop={props.onStopWaiting} />}
          {props.unknown && (
            <LostAddNotice
              disabled={!props.effectiveCanWrite}
              onInList={props.onInList}
              onAddAgain={props.onAddAgain}
            />
          )}
        </div>
      )}
    </>
  );
}

/** Renders the non-profile states (starting, signedOut, unavailable, choosing) of Tray Composer. */
export function TrayNonProfileCard(props: {
  readonly sessionState: Exclude<SessionView, { kind: "profile" }>;
  readonly onClose: () => void;
  readonly onOpenMainForSignIn: () => void;
  readonly onRetry: (event: Event) => void;
}) {
  const { sessionState } = props;
  return (
    <section className="tray-composer-card">
      <TrayHeader onClose={props.onClose} />
      {sessionState.kind === "starting" && (
        <p className="tray-status-line" role="status">
          Checking for a saved credential…
        </p>
      )}
      {sessionState.kind === "signedOut" && (
        <>
          <p className="tray-sign-in-copy">
            Sign in to Todo to add Tasks from the menu bar.
          </p>
          {sessionState.error && (
            <p className="tray-error-line" role="alert">
              {sessionState.error}
            </p>
          )}
          <div className="tray-auth-actions">
            <Button
              type="button"
              data-variant="solid"
              data-testid="tray-open-sign-in"
              onClick={props.onOpenMainForSignIn}
            >
              Open Todo to sign in
            </Button>
          </div>
        </>
      )}
      {sessionState.kind === "unavailable" && (
        <>
          <p className="tray-error-line" role="alert">
            {sessionState.error}
          </p>
          <div className="tray-auth-actions">
            <Button
              type="button"
              data-variant="outline"
              onClick={(e) => props.onRetry(e.nativeEvent)}
            >
              <Icon name="refresh" /> Retry connection
            </Button>
          </div>
        </>
      )}
      {sessionState.kind === "choosing" && (
        <>
          {sessionState.loading && (
            <p className="tray-status-line" role="status">
              Loading Profile…
            </p>
          )}
          {sessionState.error && (
            <p className="tray-error-line" role="alert">
              {sessionState.error}
            </p>
          )}
          {sessionState.profiles.length === 0 && !sessionState.loading && (
            <p className="tray-sign-in-copy">
              No Profiles are available to this credential.
            </p>
          )}
        </>
      )}
    </section>
  );
}
