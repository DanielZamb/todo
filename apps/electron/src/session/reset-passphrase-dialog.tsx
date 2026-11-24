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
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { useEffect, useId, useRef, useState } from "react";
import type {
  ProvisioningResetInput,
  ProvisioningResetResult,
} from "../../desktop/bridge.ts";
import {
  clearSecretInputs,
  submitResetPassphrase,
} from "./reset-passphrase-state.ts";
import { MAX_PASS_HINT } from "./setup-validation.ts";

export type ResetPassphraseDialogInitialState = {
  readonly busy?: boolean;
  readonly error?: string;
  readonly indeterminate?: boolean;
};

export function ResetPassphraseDialog({
  open,
  onClose,
  onReset,
  onSuccess,
  initial,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onReset: (
    input: ProvisioningResetInput,
  ) => Promise<ProvisioningResetResult>;
  readonly onSuccess: (sessionsRevoked: number) => void;
  readonly initial?: ResetPassphraseDialogInitialState;
}) {
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(() => initial?.busy ?? false);
  const [error, setError] = useState<string | undefined>(() => initial?.error);
  const [indeterminate, setIndeterminate] = useState(
    () => initial?.indeterminate ?? false,
  );

  const accountPasswordRef = useRef<HTMLInputElement>(null);
  const newPassphraseRef = useRef<HTMLInputElement>(null);
  const confirmPassphraseRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const seededRef = useRef(initial !== undefined);
  const revealId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearSecretInputs(
        accountPasswordRef.current,
        newPassphraseRef.current,
        confirmPassphraseRef.current,
      );
    };
  }, []);

  useEffect(() => {
    clearSecretInputs(
      accountPasswordRef.current,
      newPassphraseRef.current,
      confirmPassphraseRef.current,
    );
    setRevealed(false);
    if (!open) {
      setBusy(false);
      return;
    }
    if (seededRef.current) {
      seededRef.current = false;
      return;
    }
    setError(undefined);
    setIndeterminate(false);
  }, [open]);

  function handleClose() {
    if (busy) return;
    clearSecretInputs(
      accountPasswordRef.current,
      newPassphraseRef.current,
      confirmPassphraseRef.current,
    );
    setRevealed(false);
    setError(undefined);
    setIndeterminate(false);
    onClose();
  }

  async function handleSubmit() {
    if (busy) return;
    await submitResetPassphrase({
      readInputs: () => ({
        accountPassword: accountPasswordRef.current?.value ?? "",
        newPassphrase: newPassphraseRef.current?.value ?? "",
        confirmPassphrase: confirmPassphraseRef.current?.value ?? "",
      }),
      clearInputs: () => {
        clearSecretInputs(
          accountPasswordRef.current,
          newPassphraseRef.current,
          confirmPassphraseRef.current,
        );
        setRevealed(false);
      },
      onReset,
      onBusy: setBusy,
      onError: (message, nextIndeterminate) => {
        setError(message);
        setIndeterminate(nextIndeterminate);
      },
      onSuccess,
      isMounted: () => mountedRef.current,
    });
  }

  const inputType = revealed ? "text" : "password";

  return (
    <Dialog
      open={open}
      dismissible={!busy}
      onOpenChange={(next) => {
        if (!next && !busy) handleClose();
      }}
    >
      <DialogBackdrop className="access-dialog-backdrop" />
      <DialogContent
        className="access-dialog"
        data-testid="reset-passphrase-dialog"
      >
        <DialogTitle className="access-dialog-title">
          Reset Owner passphrase
        </DialogTitle>
        <DialogDescription className="access-dialog-description">
          Verify your macOS login password to set a new Owner passphrase.
          Existing sessions will be signed out.
        </DialogDescription>

        {error && (
          <p
            role="alert"
            className="access-error access-dialog-alert"
            data-testid="reset-passphrase-error"
            data-indeterminate={indeterminate ? "true" : undefined}
          >
            {error}
          </p>
        )}

        <form
          className="access-form"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <Field>
            <FieldLabel>macOS login password</FieldLabel>
            <Input
              ref={accountPasswordRef}
              data-testid="reset-passphrase-account-password"
              type={inputType}
              autoComplete="current-password"
              required
              disabled={busy}
              spellCheck={false}
              data-agent-secret
            />
          </Field>

          <Field>
            <FieldLabel>New Owner passphrase ({MAX_PASS_HINT})</FieldLabel>
            <Input
              ref={newPassphraseRef}
              data-testid="reset-passphrase-new"
              type={inputType}
              autoComplete="new-password"
              required
              disabled={busy}
              spellCheck={false}
              data-agent-secret
            />
          </Field>

          <Field>
            <FieldLabel>Confirm new passphrase</FieldLabel>
            <Input
              ref={confirmPassphraseRef}
              data-testid="reset-passphrase-confirm"
              type={inputType}
              autoComplete="new-password"
              required
              disabled={busy}
              spellCheck={false}
              data-agent-secret
            />
          </Field>

          <label className="access-reveal" htmlFor={revealId}>
            <Switch
              id={revealId}
              aria-label="Reveal passwords"
              checked={revealed}
              disabled={busy}
              onCheckedChange={setRevealed}
            >
              <SwitchThumb />
            </Switch>
            Reveal passwords
          </label>

          <footer className="access-dialog-actions">
            <Button
              type="button"
              data-testid="reset-passphrase-cancel"
              disabled={busy}
              onClick={handleClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="access-primary"
              data-variant="solid"
              data-testid="reset-passphrase-submit"
              disabled={busy}
            >
              {busy ? "Resetting…" : "Reset passphrase"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
