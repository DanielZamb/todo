import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useEffect, useId, useRef, useState } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { Profile, ProfileId } from "../session/session-profiles.ts";
import {
  MAX_PROFILE_NAME,
  resolveCreatedProfile,
  validateProfileName,
} from "./profile-lifecycle-state.ts";
import "./profile-lifecycle.css";

export type ProfileCreateDialogInitialState = {
  readonly name?: string;
  readonly switchAfterCreate?: boolean;
  readonly busy?: boolean;
  readonly error?: string;
};

export function ProfileCreateDialog({
  open,
  profiles,
  bridge,
  session,
  canWrite,
  onClose,
  onSwitchProfile,
  initial,
}: {
  readonly open: boolean;
  readonly profiles: readonly Profile[];
  readonly bridge: Pick<DesktopBridge, "provisioning">;
  readonly session: DesktopSession;
  readonly canWrite: boolean;
  readonly onClose: () => void;
  readonly onSwitchProfile: (profileId: ProfileId, event: Event) => void;
  readonly initial?: ProfileCreateDialogInitialState;
}) {
  const [name, setName] = useState(() => initial?.name ?? "");
  const [switchAfterCreate, setSwitchAfterCreate] = useState(
    () => initial?.switchAfterCreate ?? true,
  );
  const [busy, setBusy] = useState(() => initial?.busy ?? false);
  const [error, setError] = useState<string | undefined>(() => initial?.error);

  const mountedRef = useRef(true);
  const seededRef = useRef(initial !== undefined);
  const switchId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setBusy(false);
      return;
    }
    if (seededRef.current) {
      seededRef.current = false;
      return;
    }
    setName("");
    setSwitchAfterCreate(true);
    setError(undefined);
  }, [open]);

  async function handleSubmit(event: Event) {
    if (!canWrite || busy) return;
    if (!bridge.provisioning) {
      setError("Local provisioning is unavailable in this environment.");
      return;
    }
    const validated = validateProfileName(name, profiles);
    if (!validated.ok) {
      setError(validated.error);
      return;
    }
    setBusy(true);
    setError(undefined);
    const result = await bridge.provisioning.initialize({
      profile: validated.name,
    });
    if (!mountedRef.current) return;
    if (!result.ok) {
      setBusy(false);
      setError(result.message);
      return;
    }
    const refreshed = await session.refreshProfiles();
    if (!mountedRef.current) return;
    setBusy(false);
    if (refreshed.kind === "ok" && switchAfterCreate) {
      const created = resolveCreatedProfile(
        refreshed.value,
        result.profileName,
      );
      onClose();
      if (created) {
        onSwitchProfile(created.id, event);
      }
      return;
    }
    onClose();
  }

  return (
    <Dialog
      open={open}
      dismissible={!busy}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogBackdrop className="profile-dialog-backdrop" />
      <DialogContent
        className="profile-dialog"
        data-testid="profile-create-dialog"
      >
        <DialogTitle>Create Profile</DialogTitle>
        <DialogDescription>
          Create a new Profile workspace in this database via local
          provisioning.
        </DialogDescription>

        {!canWrite && (
          <div className="profile-dialog-banner" role="status">
            <p>Offline (read only): reconnect before creating a Profile.</p>
          </div>
        )}

        <form
          className="profile-dialog-form"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit(event.nativeEvent);
          }}
        >
          <Field>
            <FieldLabel>Profile name</FieldLabel>
            <Input
              data-testid="profile-create-name"
              maxLength={MAX_PROFILE_NAME}
              placeholder="e.g. Personal"
              value={name}
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                setError(undefined);
              }}
            />
          </Field>

          <label className="profile-checkbox-row" htmlFor={switchId}>
            <input
              id={switchId}
              type="checkbox"
              checked={switchAfterCreate}
              disabled={busy}
              onChange={(event) => setSwitchAfterCreate(event.target.checked)}
            />
            <span>Switch to this Profile after creating it</span>
          </label>

          {error && (
            <div className="profile-dialog-alert" role="alert">
              <p>{error}</p>
            </div>
          )}

          <footer className="profile-dialog-footer">
            <Button type="button" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              data-variant="solid"
              data-testid="profile-create-submit"
              disabled={!canWrite || busy}
            >
              {busy ? "Creating…" : "Create Profile"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
