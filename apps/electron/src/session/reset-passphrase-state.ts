import type {
  ProvisioningResetErrorCode,
  ProvisioningResetInput,
  ProvisioningResetResult,
} from "../../desktop/bridge.ts";
import {
  MAX_PASSPHRASE_LENGTH,
  MIN_PASSPHRASE_LENGTH,
} from "./setup-validation.ts";

export const MAX_ACCOUNT_PASSWORD_BYTES = 4096;

export type ResetPassphraseField =
  | "accountPassword"
  | "newPassphrase"
  | "confirmPassphrase";

export type ResetPassphraseFormValues = {
  readonly accountPassword: string;
  readonly newPassphrase: string;
  readonly confirmPassphrase: string;
};

export function validateResetPassphraseForm(raw: ResetPassphraseFormValues):
  | { readonly ok: true; readonly input: ProvisioningResetInput }
  | {
      readonly ok: false;
      readonly field: ResetPassphraseField;
      readonly error: string;
    } {
  const { accountPassword, newPassphrase, confirmPassphrase } = raw;
  if (accountPassword.length === 0) {
    return {
      ok: false,
      field: "accountPassword",
      error: "Enter your macOS login password.",
    };
  }
  if (
    accountPassword.includes("\n") ||
    accountPassword.includes("\0") ||
    new TextEncoder().encode(accountPassword).byteLength >
      MAX_ACCOUNT_PASSWORD_BYTES
  ) {
    return {
      ok: false,
      field: "accountPassword",
      error:
        "macOS login password contains unsupported characters or is too long.",
    };
  }
  if (newPassphrase.includes("\0")) {
    return {
      ok: false,
      field: "newPassphrase",
      error: "Owner passphrase cannot contain NUL bytes.",
    };
  }
  if (
    newPassphrase.length < MIN_PASSPHRASE_LENGTH ||
    newPassphrase.length > MAX_PASSPHRASE_LENGTH
  ) {
    return {
      ok: false,
      field: "newPassphrase",
      error: `Owner passphrase must be between ${MIN_PASSPHRASE_LENGTH} and ${MAX_PASSPHRASE_LENGTH} characters.`,
    };
  }
  if (newPassphrase !== confirmPassphrase) {
    return {
      ok: false,
      field: "confirmPassphrase",
      error: "New passphrase and confirmation do not match.",
    };
  }
  return {
    ok: true,
    input: { accountPassword, newPassphrase },
  };
}

export function formatResetConfirmation(sessionsRevoked: number): string {
  if (sessionsRevoked === 0) {
    return "Owner passphrase reset. Sign in with your new passphrase.";
  }
  const noun = sessionsRevoked === 1 ? "session" : "sessions";
  return `Owner passphrase reset (${sessionsRevoked} active ${noun} revoked). Sign in with your new passphrase.`;
}

export function resetErrorSummary(
  result: Extract<ProvisioningResetResult, { readonly ok: false }>,
): { readonly message: string; readonly indeterminate: boolean } {
  return {
    message: result.message,
    indeterminate: result.code === "write_outcome_unknown",
  };
}

export function clearSecretInputs(
  ...inputs: readonly (HTMLInputElement | null)[]
) {
  for (const input of inputs) {
    if (input) input.value = "";
  }
}

export type SubmitResetOutcome =
  | { readonly outcome: "invalid"; readonly error: string }
  | { readonly outcome: "unmounted" }
  | { readonly outcome: "ok"; readonly sessionsRevoked: number }
  | {
      readonly outcome: "error";
      readonly code: ProvisioningResetErrorCode;
      readonly indeterminate: boolean;
    };

export async function submitResetPassphrase({
  readInputs,
  clearInputs,
  onReset,
  onBusy,
  onError,
  onSuccess,
  isMounted,
}: {
  readonly readInputs: () => ResetPassphraseFormValues;
  readonly clearInputs: () => void;
  readonly onReset: (
    input: ProvisioningResetInput,
  ) => Promise<ProvisioningResetResult>;
  readonly onBusy: (busy: boolean) => void;
  readonly onError: (
    message: string | undefined,
    indeterminate: boolean,
  ) => void;
  readonly onSuccess: (sessionsRevoked: number) => void;
  readonly isMounted: () => boolean;
}): Promise<SubmitResetOutcome> {
  const validated = validateResetPassphraseForm(readInputs());
  if (!validated.ok) {
    onError(validated.error, false);
    return { outcome: "invalid", error: validated.error };
  }
  clearInputs();
  onBusy(true);
  onError(undefined, false);
  let result: ProvisioningResetResult;
  try {
    result = await onReset(validated.input);
  } catch {
    result = {
      ok: false,
      code: "failed",
      message: "Could not reset Owner passphrase.",
    };
  }
  if (!isMounted()) return { outcome: "unmounted" };
  onBusy(false);
  if (result.ok) {
    onSuccess(result.sessionsRevoked);
    return { outcome: "ok", sessionsRevoked: result.sessionsRevoked };
  }
  const summary = resetErrorSummary(result);
  onError(summary.message, summary.indeterminate);
  return {
    outcome: "error",
    code: result.code,
    indeterminate: summary.indeterminate,
  };
}
